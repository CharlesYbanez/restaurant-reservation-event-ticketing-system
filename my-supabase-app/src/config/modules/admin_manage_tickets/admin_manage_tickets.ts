import { showTableSkeleton, showGridSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { logoutAdmin, protectAdminBackForwardCache } from "../shared/adminSession.ts";
import { showToast, confirmModal } from "../shared/forkfulUI.ts";
import { matchesTextAndDateSearch, manilaDateKey } from "../shared/dateSearch.ts";

protectAdminBackForwardCache();

type EventRow = {
 event_id:number;
 title:string;
 description:string;
 category:string;
 event_date:string;
 start_time:string;
 end_time:string;
 location:string;
 price:number;
 price_unit:string;
 max_tickets:number;
 tickets_sold:number;
 status:string;
 image_url?:string|null;
 is_archived:boolean;
 archived_at?:string|null;
};

type TicketRow = {
 ticket_type_id:number;
 event_id:number;
 ticket_type:string;
 description:string;
 price:number;
 quantity_available:number;
 quantity_sold:number;
 is_active:boolean;
};

type Registration = {
 registration_id:number;
 event_id:number;
 customer_id:number;
 ticket_qty:number;
 total_price:number;
 status:string;
 payment_status:string;
 created_at:string;
 confirmation_code?:string;
};

const $=<T extends HTMLElement>(s:string)=>document.querySelector<T>(s);

const eventRows=$("#eventRows") as HTMLTableSectionElement;
const archivedEventRows=$("#archivedEventRows") as HTMLTableSectionElement;
const ticketRows=$("#ticketRows") as HTMLTableSectionElement;
const registrationRows=$("#registrationRows") as HTMLTableSectionElement;

let events:EventRow[]=[];
let tickets:TicketRow[]=[];
let registrations:Registration[]=[];
let customerNames=new Map<number,string>();
let closedDates = new Set<string>();
type ReservationCounts = { lunch: number; dinner: number };
let selectedDateReservationCounts = new Map<string, ReservationCounts>();
let selectedDateCountErrors = new Map<string, string>();
let selectedDetailsLoadToken = 0;
let selectedClosedDate = manilaDatePlusDays(0);
let displayedCalendarMonth = selectedClosedDate.slice(0, 7);

function msg(text:string,ok=false){
 const el=$("#pageMessage")!;
 el.textContent=text;
 el.style.color=ok?"#176a45":"#8b2c35";
 showToast(text,ok?"success":"error");
}

function openModal(id:string){const modal=$<HTMLElement>(`#${id}`);if(modal)modal.hidden=false;}
function closeModal(id:string){const modal=$<HTMLElement>(`#${id}`);if(modal)modal.hidden=true;}
document.querySelectorAll<HTMLElement>("[data-close-modal]").forEach(button=>button.addEventListener("click",()=>{
 closeModal(button.dataset.closeModal!);
 if(button.dataset.closeModal==="archiveEventModal"){
  pendingArchiveEvent=null;
  const confirm=$("#confirmArchiveEventButton") as HTMLButtonElement|null;
  if(confirm)confirm.disabled=false;
 }
 if(button.dataset.closeModal==="permanentDeleteEventModal")pendingPermanentDeleteEvent=null;
}));
document.querySelectorAll<HTMLElement>(".forkful-modal-overlay").forEach(modal=>modal.addEventListener("click",event=>{
 if(event.target!==modal)return;
 modal.hidden=true;
 if(modal.id==="archiveEventModal"){
  pendingArchiveEvent=null;
  const confirm=$("#confirmArchiveEventButton") as HTMLButtonElement|null;
  if(confirm)confirm.disabled=false;
 }
 if(modal.id==="permanentDeleteEventModal")pendingPermanentDeleteEvent=null;
}));
document.addEventListener("keydown",event=>{
 if(event.key!=="Escape")return;
 document.querySelectorAll<HTMLElement>(".forkful-modal-overlay:not([hidden])").forEach(modal=>modal.hidden=true);
 pendingArchiveEvent=null;pendingPermanentDeleteEvent=null;
 const confirm=$("#confirmArchiveEventButton") as HTMLButtonElement|null;
 if(confirm)confirm.disabled=false;
});
function setField(id:string,value:string){const field=$<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>(`#${id}`);if(field)field.value=value;}
function getText(data:FormData,key:string){return String(data.get(key)??"");}
let pendingArchiveEvent:EventRow|null=null;
let pendingPermanentDeleteEvent:EventRow|null=null;
let pendingCancelEvent:EventRow|null=null;
let eventListView:"active"|"archive"="active";


// FORKFUL: Keep event date rules consistent with the database's Asia/Manila clock.
function manilaDatePlusDays(days:number){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Manila",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const value=(type:string)=>Number(parts.find(part=>part.type===type)?.value??0);
 const date=new Date(Date.UTC(value("year"),value("month")-1,value("day")+days));
 return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,"0")}-${String(date.getUTCDate()).padStart(2,"0")}`;
}

function eventHasEnded(item:Pick<EventRow,"event_date"|"end_time">){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Manila",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
 const value=(type:string)=>parts.find(part=>part.type===type)?.value??"00";
 const now=`${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}:${value("second")}`;
 return `${item.event_date}T${String(item.end_time).slice(0,8)}`<=now;
}

function showEventValidation(title:string,message:string){
 const titleEl=$("#eventValidationTitle");
 const messageEl=$("#eventValidationMessage");
 if(titleEl)titleEl.textContent=title;
 if(messageEl)messageEl.textContent=message;
 openModal("eventValidationModal");
}

function eventDateError(date:string,exceptEventId?:number){
 if(!date)return "Choose an event date.";
 if(date<manilaDatePlusDays(2))return "Event date must be at least 2 days after today. Choose a later date.";
 if(closedDates.has(date))return "The restaurant is closed on this date. Choose another date.";
 if(events.some(item=>item.event_date===date&&item.event_id!==exceptEventId))return "An event already exists on this date. Choose another date.";
 return "";
}

function showEventFormError(error:unknown,fallback:string){
 const message=error instanceof Error?error.message:fallback;
 if(/event already exists on this date/i.test(message))showEventValidation("An event already exists on this date",message);
 else if(/restaurant is closed/i.test(message))showEventValidation("Date is closed",message);
 else if(/at least 2 days|two days after today/i.test(message))showEventValidation("Invalid event date",message);
 else msg(message);
}

function applyEventDateMinimums(){
 const minimum=manilaDatePlusDays(2);
 const addDate=$("#eventDate") as HTMLInputElement|null;
 const editDate=$("#editEventDate") as HTMLInputElement|null;
 if(addDate)addDate.min=minimum;
 if(editDate)editDate.min=minimum;
}

function esc(s:string){
 return s.replace(/[&<>"']/g,c=>({
  "&":"&amp;",
  "<":"&lt;",
  ">":"&gt;",
  '"':"&quot;",
  "'":"&#39;"
 }[c]!));
}

async function action(body:Record<string,unknown>){
 const {data,error}=await supabase.functions.invoke("employee-admin",{body});

 if(error){
  const response=(error as {context?:Response}).context;
  const responseBody=response?await response.clone().json().catch(()=>null):null;
  throw new Error(responseBody?.error||error.message);
 }
 if(data?.error)throw new Error(data.error);

 return data;
}

async function verifyAdmin(){
 const {data,error}=await supabase.auth.getUser();

 if(error||!data.user){
  location.href="../staff_login/staff_login.html";
  return false;
 }

 // Existing RPC checks the linked employee, active status, and role in one database request.
 const {data:role,error:roleError}=await supabase.rpc("current_employee_role");

 if(roleError||!role){
  try{
   await supabase.functions.invoke("employee-admin",{
    body:{action:"log_auth_event",auth_action:"logout"}
   });
  }catch{}

  await supabase.auth.signOut();
  location.href="../staff_login/staff_login.html";
  return false;
 }

 const roleName=String(role);

 if(!["Admin","Superadmin"].includes(roleName)){
  location.href="../staff_dashboard/staff_dashboard.html";
  return false;
 }

 $("#currentRole")!.textContent=roleName;

 return true;
}

function fillEventSelectors(){
 const activeEvents=events.filter(e=>!e.is_archived);
 const activeOptions=activeEvents.map(e=>
  `<option value="${e.event_id}">${esc(e.title)}</option>`
 ).join("");
 const allEventOptions=events.map(e=>
  `<option value="${e.event_id}">${esc(e.title)}${e.is_archived?" (Archived)":""}</option>`
 ).join("");
 const activeAll='<option value="all">All active events</option>'+activeOptions;
 const historyAll='<option value="all">All events</option>'+allEventOptions;

 const filter=$("#ticketEventFilter") as HTMLSelectElement;
 const regFilter=$("#registrationEventFilter") as HTMLSelectElement;
 const ticketEvent=$("#ticketEventId") as HTMLSelectElement;

 const oldFilter=filter.value;
 const oldReg=regFilter.value;
 const oldTicket=ticketEvent.value;

 filter.innerHTML=activeAll;
 regFilter.innerHTML=historyAll;
 ticketEvent.innerHTML='<option value="">Choose event</option>'+activeOptions;

 if(activeEvents.some(e=>String(e.event_id)===oldFilter))filter.value=oldFilter;
 if(events.some(e=>String(e.event_id)===oldReg))regFilter.value=oldReg;
 if(activeEvents.some(e=>String(e.event_id)===oldTicket))ticketEvent.value=oldTicket;
}

async function loadAll(){
 [eventRows, archivedEventRows, ticketRows, registrationRows].forEach((body:any) => { if (body) showTableSkeleton(body, body === registrationRows ? 7 : 6, 4); });
 const closedCalendarGrid=document.querySelector<HTMLElement>("#closedCalendarGrid");
 if(closedCalendarGrid)showGridSkeleton(closedCalendarGrid,35);
 try {
 const [ev,tr,rr,cd]=await Promise.all([
  supabase.from("restauranteventsdb")
   .select("event_id,title,description,category,event_date,start_time,end_time,location,price,price_unit,max_tickets,tickets_sold,status,image_url,is_archived,archived_at")
   .order("event_date",{ascending:false}),

  supabase.from("ticketsdb")
   .select("ticket_type_id,event_id,ticket_type,description,price,quantity_available,quantity_sold,is_active")
   .order("event_id"),

  supabase.from("eventregistrationdb")
   .select("registration_id,event_id,customer_id,ticket_qty,total_price,status,payment_status,created_at,confirmation_code")
   .order("created_at",{ascending:false})
   .limit(500),
  supabase.from("closed_dates").select("closed_date,reason").order("closed_date"),
 ]);

 if(ev.error)throw new Error(`Events: ${ev.error.message}`);
 if(tr.error)throw new Error(`Tickets: ${tr.error.message}`);
 if(rr.error)throw new Error(`Registrations: ${rr.error.message}`);
 if(cd.error)throw new Error(`Closed dates: ${cd.error.message}`);
 [eventRows, archivedEventRows, ticketRows, registrationRows].forEach((body:any) => finishSkeleton(body));

 closedDates = new Set((cd.data??[]).map(row=>String(row.closed_date).slice(0,10)));
 events=(ev.data??[]) as EventRow[];
 tickets=(tr.data??[]) as TicketRow[];
 registrations=(rr.data??[]) as Registration[];

 // Only fetch customer names needed by the displayed registrations.
 const customerIds=[...new Set(registrations.map(r=>r.customer_id))];

 if(customerIds.length){
  const {data,error}=await supabase
   .from("customeraccountdb")
   .select("customer_id,first_name,last_name")
   .in("customer_id",customerIds);

  if(error)throw new Error(`Customers: ${error.message}`);

  customerNames=new Map(
   (data??[]).map((c:{
    customer_id:number;
    first_name:string|null;
    last_name:string|null;
   })=>[
    c.customer_id,
    `${c.first_name??""} ${c.last_name??""}`.trim()||`Customer #${c.customer_id}`
   ])
  );
 }else{
  customerNames=new Map<number,string>();
 }

 fillEventSelectors();
 renderEvents();
 renderClosedDateCalendar();
 renderTickets();
 renderRegistrations();
 } catch (error) {
  [eventRows, archivedEventRows, ticketRows, registrationRows].forEach((body:any) => {
   finishSkeleton(body);
   if (body) body.innerHTML = `<tr><td colspan="${body === registrationRows ? 7 : 6}" class="empty-state">Records could not be loaded.</td></tr>`;
  });
  setLoadedText($("#eventCount"),"Event records unavailable");
  setLoadedText($("#closedCalendarMonth"),"Calendar unavailable");
  if(closedCalendarGrid){finishSkeleton(closedCalendarGrid);closedCalendarGrid.innerHTML='<p class="calendar-message">Restaurant calendar could not be loaded.</p>';}
  throw error;
 }
}

function formatClosedDate(date:string){
 return new Date(`${date}T12:00:00+08:00`).toLocaleDateString("en-PH",{timeZone:"Asia/Manila",weekday:"long",month:"long",day:"numeric",year:"numeric"});
}

function renderClosedDateCalendar(){
 const heading=$("#closedCalendarMonth");
 const grid=$("#closedCalendarGrid");
 const selectedLabel=$("#closedDateSelectedLabel");
 const eventList=$("#closedDateEventList");
 const reservationCountsLabel=$("#closedDateReservationCounts");
 const toggle=$("#toggleClosedDateButton") as HTMLButtonElement|null;
 if(!heading||!grid)return;
 finishSkeleton(grid);

 const [year,month]=displayedCalendarMonth.split("-").map(Number);
 if(!year||!month)return;
 const firstWeekday=new Date(Date.UTC(year,month-1,1)).getUTCDay();
 const daysInMonth=new Date(Date.UTC(year,month,0)).getUTCDate();
 const monthDate=new Date(Date.UTC(year,month-1,1));
 const today=manilaDatePlusDays(0);
 setLoadedText(heading,monthDate.toLocaleDateString("en-PH",{month:"long",year:"numeric",timeZone:"UTC"}));
 const eventMap=new Map<string,EventRow[]>();
 for(const item of events){if(item.is_archived)continue;const list=eventMap.get(item.event_date)??[];list.push(item);eventMap.set(item.event_date,list);}
 let html="";
 for(let i=0;i<firstWeekday;i++)html+='<span class="closed-calendar-empty" aria-hidden="true"></span>';
 for(let day=1;day<=daysInMonth;day++){
  const date=`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
  const dayEvents=eventMap.get(date)??[];
  const isClosed=closedDates.has(date);
  const isPast=date<today;
  const selected=date===selectedClosedDate;
  const classes=["closed-calendar-day",isClosed?"is-closed":"",isPast?"is-past":"",dayEvents.length?"has-event":"",selected?"is-selected":""].filter(Boolean).join(" ");
  const title=[formatClosedDate(date),isPast?"Past date — view only":"",isClosed?"Restaurant closed":"",...dayEvents.map(item=>`Event: ${item.title}`)].filter(Boolean).join(" · ");
  // Past dates stay clickable so administrators can inspect their activity, but their controls remain read-only.
  html+=`<button type="button" class="${classes}" data-closed-calendar-date="${date}" aria-pressed="${selected}" title="${esc(title)}"><span>${day}</span>${dayEvents.length?`<small>${dayEvents.length} event${dayEvents.length===1?"":"s"}</small>`:""}</button>`;
 }
 grid.innerHTML=html;

 const selectedEvents=eventMap.get(selectedClosedDate)??[];
 const counts=selectedDateReservationCounts.get(selectedClosedDate);
 const countError=selectedDateCountErrors.get(selectedClosedDate);
 const isPast=!!selectedClosedDate&&selectedClosedDate<today;
 const isClosed=closedDates.has(selectedClosedDate);
 const hasExistingActivity=selectedEvents.length>0||!!(counts&&(counts.lunch+counts.dinner)>0);
 if(selectedLabel)selectedLabel.textContent=selectedClosedDate?formatClosedDate(selectedClosedDate):"Select a date";
 if(eventList){
  const eventSummary=selectedEvents.length
   ? selectedEvents.map(item=>`${item.title} (${String(item.start_time).slice(0,5)}–${String(item.end_time).slice(0,5)})`).join(" · ")
   : "No event is scheduled on this date.";
  eventList.textContent=eventSummary;
 }
 if(reservationCountsLabel){
  reservationCountsLabel.textContent=countError
   ? `Reservation counts could not be loaded: ${countError}`
   : counts
    ? `Reservations — Lunch: ${counts.lunch} · Dinner: ${counts.dinner} · Total: ${counts.lunch+counts.dinner}`
    : "Loading lunch and dinner reservation counts…";
 }
 if(toggle){
  const countsLoaded=!!counts;
  const cannotClose=!isClosed&&hasExistingActivity;
  toggle.disabled=!selectedClosedDate||isPast||!countsLoaded||cannotClose;
  toggle.textContent=isPast
   ? "Past date (view only)"
   : cannotClose
    ? "Cannot close: existing activity"
    : isClosed?"Re-open this date":"Close this date";
  toggle.classList.toggle("btn-outline-secondary",isClosed||isPast||cannotClose);
  toggle.classList.toggle("btn-burgundy",!isClosed&&!isPast&&!cannotClose);
 }
}

async function loadSelectedDateReservationCounts(date:string){
 const token=++selectedDetailsLoadToken;
 selectedDateReservationCounts.delete(date);
 selectedDateCountErrors.delete(date);
 renderClosedDateCalendar();
 const [lunchResult,dinnerResult]=await Promise.all([
  supabase.from("tablereservationdb").select("reservation_id",{count:"exact",head:true})
   .eq("reservation_date",date).eq("time_block","lunch"),
  supabase.from("tablereservationdb").select("reservation_id",{count:"exact",head:true})
   .eq("reservation_date",date).eq("time_block","dinner"),
 ]);
 if(token!==selectedDetailsLoadToken||selectedClosedDate!==date)return;
 if(lunchResult.error||dinnerResult.error){
  selectedDateCountErrors.set(date,lunchResult.error?.message??dinnerResult.error?.message??"Unknown error");
  renderClosedDateCalendar();
  const toggle=$("#toggleClosedDateButton") as HTMLButtonElement|null;
  if(toggle)toggle.disabled=true;
  return;
 }
 selectedDateReservationCounts.set(date,{
  lunch:lunchResult.count??0,
  dinner:dinnerResult.count??0,
 });
 renderClosedDateCalendar();
}

async function refreshClosedDates(){
 const {data,error}=await supabase.from("closed_dates").select("closed_date,reason").order("closed_date");
 if(error)throw error;
 closedDates=new Set((data??[]).map(row=>String(row.closed_date).slice(0,10)));
 renderClosedDateCalendar();
}

async function toggleSelectedClosedDate(){
 if(!selectedClosedDate)return;
 const date=selectedClosedDate;
 if(date<manilaDatePlusDays(0)){
  showToast("Past dates are view-only. They cannot be closed or re-opened.","error");
  return;
 }
 try{
  if(closedDates.has(date)){
   const confirmed=await confirmModal({
    title:"Re-open restaurant date?",
    message:`Re-open ${formatClosedDate(date)}? Customers will be able to request table reservations on this date, subject to availability.`,
    confirmText:"Re-open date"
   });
   if(!confirmed)return;
   const {error}=await supabase.from("closed_dates").delete().eq("closed_date",date);
   if(error)throw error;
   showToast("Restaurant date re-opened.","success");
  }else{
   const [eventResult,lunchResult,dinnerResult]=await Promise.all([
    supabase.from("restauranteventsdb").select("event_id",{count:"exact",head:true}).eq("event_date",date).eq("is_archived",false),
    supabase.from("tablereservationdb").select("reservation_id",{count:"exact",head:true}).eq("reservation_date",date).eq("time_block","lunch"),
    supabase.from("tablereservationdb").select("reservation_id",{count:"exact",head:true}).eq("reservation_date",date).eq("time_block","dinner"),
   ]);
   if(eventResult.error)throw eventResult.error;
   if(lunchResult.error)throw lunchResult.error;
   if(dinnerResult.error)throw dinnerResult.error;
   const eventCount=eventResult.count??0;
   const lunchCount=lunchResult.count??0;
   const dinnerCount=dinnerResult.count??0;
   const reservationCount=lunchCount+dinnerCount;
   if(eventCount>0||reservationCount>0){
    const reasons=[];
    if(eventCount>0)reasons.push(`${eventCount} event(s)`);
    if(reservationCount>0)reasons.push(`${reservationCount} reservation(s): lunch ${lunchCount}, dinner ${dinnerCount}`);
    showToast(`Cannot close ${formatClosedDate(date)} because it already has ${reasons.join(" and ")}.`,"error");
    return;
   }
   const confirmed=await confirmModal({
    title:"Close this restaurant date?",
    message:`Close ${formatClosedDate(date)}? Customers will not be able to make new table reservations and administrators will not be able to create or move events onto this date.`,
    confirmText:"Close date",
    danger:true
   });
   if(!confirmed)return;
   const {error}=await supabase.from("closed_dates").insert({closed_date:date,reason:"Restaurant closed"});
   if(error)throw error;
   showToast("Restaurant date closed.","success");
  }
  await refreshClosedDates();
 }catch(error){
  const message=error instanceof Error?error.message:"Could not update the restaurant calendar.";
  showToast(message,"error");
 }
}

$("#closedCalendarPrevious")?.addEventListener("click",()=>{
 const [year,month]=displayedCalendarMonth.split("-").map(Number);
 const date=new Date(Date.UTC(year,month-2,1));
 displayedCalendarMonth=`${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,"0")}`;
 renderClosedDateCalendar();
});
$("#closedCalendarNext")?.addEventListener("click",()=>{
 const [year,month]=displayedCalendarMonth.split("-").map(Number);
 const date=new Date(Date.UTC(year,month,1));
 displayedCalendarMonth=`${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,"0")}`;
 renderClosedDateCalendar();
});
$("#closedCalendarGrid")?.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLButtonElement>("[data-closed-calendar-date]");
 if(!button)return;
 selectedClosedDate=button.dataset.closedCalendarDate??"";
 displayedCalendarMonth=selectedClosedDate.slice(0,7);
 renderClosedDateCalendar();
 if(selectedClosedDate)void loadSelectedDateReservationCounts(selectedClosedDate);
});
$("#toggleClosedDateButton")?.addEventListener("click",()=>void toggleSelectedClosedDate());

function renderEventViews(){
 const activeWrap=$("#activeEventsTableWrap");
 const archiveWrap=$("#archivedEventsTableWrap");
 const activeButton=$("#activeEventsViewButton") as HTMLButtonElement|null;
 const archiveButton=$("#archivedEventsViewButton") as HTMLButtonElement|null;
 if(activeWrap)activeWrap.hidden=eventListView!=="active";
 if(archiveWrap)archiveWrap.hidden=eventListView!=="archive";
 if(activeButton){activeButton.classList.toggle("active",eventListView==="active");activeButton.setAttribute("aria-pressed",String(eventListView==="active"));}
 if(archiveButton){archiveButton.classList.toggle("active",eventListView==="archive");archiveButton.setAttribute("aria-pressed",String(eventListView==="archive"));}
}

function filteredEventRows(rows:EventRow[]){
 const searchText=( $("#eventsTableSearch") as HTMLInputElement|null)?.value.trim()??"";
 const status=( $("#eventsTableStatusFilter") as HTMLSelectElement|null)?.value??"all";
 const from=( $("#eventsTableDateFrom") as HTMLInputElement|null)?.value??"";
 const to=( $("#eventsTableDateTo") as HTMLInputElement|null)?.value??"";
 return rows.filter(e=>{const displayStatus=e.status==="cancelled"?"cancelled":(e.status==="done"||(eventHasEnded(e)&&e.status!=="cancelled"))?"done":"upcoming";return (status==="all"||displayStatus===status)&&(!from||e.event_date>=from)&&(!to||e.event_date<=to)&&matchesTextAndDateSearch(searchText,[e.event_id,e.title,e.category,e.location,displayStatus],[e.event_date]);});
}

function renderEvents(){
 const activeEvents=filteredEventRows(events.filter(e=>!e.is_archived));
 const archivedEvents=filteredEventRows(events.filter(e=>e.is_archived));
 setLoadedText($("#eventCount"),`${activeEvents.length} active event(s) · ${archivedEvents.length} archived (matching filters)`);

 if(!activeEvents.length){
  eventRows.innerHTML='<tr><td colspan="6" class="empty-state">No active events match these filters.</td></tr>';
 }else{
  eventRows.innerHTML=activeEvents.map(e=>{
   const pastCancelled=e.status==="cancelled"&&eventHasEnded(e);
   const locked=e.status==="done"||(eventHasEnded(e)&&e.status!=="cancelled");
   const displayStatus=e.status==="cancelled"?"cancelled":locked?"done":e.status;
   return `
   <tr>
    <td>
     ${e.image_url?`<img src="${esc(e.image_url)}" alt="" style="width:54px;height:42px;object-fit:cover;border-radius:6px;margin-right:8px">`:""}
     <strong>${esc(e.title)}</strong><br>
     <span class="text-secondary">${esc(e.category||"Other")} · ${esc(e.location||"Forkful Pasta Bar")}</span>
    </td>
    <td>
     ${esc(e.event_date)}<br>
     <span class="text-secondary">${esc(e.start_time)}–${esc(e.end_time)}</span>
    </td>
    <td>₱${Number(e.price).toFixed(2)} / ${esc(e.price_unit)}</td>
    <td>${e.tickets_sold} / ${e.max_tickets}</td>
    <td>
     <span class="badge ${displayStatus==="upcoming"?"text-bg-success":displayStatus==="cancelled"?"text-bg-danger":"text-bg-secondary"}">
      ${displayStatus==="done"?"Done":displayStatus==="cancelled"?"Cancelled":"Upcoming"}
     </span>
    </td>
    <td>
     ${pastCancelled?`<div class="action-buttons"><button class="btn btn-outline-danger" data-event-action="archive" data-id="${e.event_id}">Archive</button></div>`:locked?'<span class="text-secondary">No actions available</span>':`<div class="action-buttons">
      <button class="btn btn-outline-secondary" data-event-action="edit" data-id="${e.event_id}">Edit</button>
      <button class="btn btn-outline-warning" data-event-action="status" data-id="${e.event_id}">${e.status==="cancelled"?"Reopen":"Change status"}</button>
      <button class="btn btn-outline-danger" data-event-action="archive" data-id="${e.event_id}">Archive</button>
     </div>`}
    </td>
   </tr>`;
  }).join("");
 }

 if(!archivedEvents.length){
  archivedEventRows.innerHTML='<tr><td colspan="6" class="empty-state">No archived events match these filters.</td></tr>';
 }else{
  archivedEventRows.innerHTML=archivedEvents.map(e=>{
   const hasRegistrationHistory=registrations.some(r=>r.event_id===e.event_id);
   const archivedOn=e.archived_at?new Date(e.archived_at).toLocaleDateString("en-PH",{year:"numeric",month:"short",day:"numeric",timeZone:"Asia/Manila"}):"—";
   const displayStatus=e.status==="cancelled"?"Cancelled":e.status==="done"||eventHasEnded(e)?"Done":"Upcoming";
   return `
    <tr class="archived-event-row">
     <td><strong>${esc(e.title)}</strong><br><span class="text-secondary">${esc(e.category||"Other")} · ${esc(e.location||"Forkful Pasta Bar")}</span></td>
     <td>${esc(e.event_date)}<br><span class="text-secondary">${esc(e.start_time)}–${esc(e.end_time)}</span></td>
     <td><span class="badge ${displayStatus==="Cancelled"?"text-bg-danger":"text-bg-secondary"}">${displayStatus}</span></td>
     <td>${hasRegistrationHistory?"Preserved":"No registrations"}</td>
     <td>${esc(archivedOn)}</td>
     <td><div class="archive-action-buttons">
      <button class="btn btn-outline-secondary" data-archive-action="restore" data-id="${e.event_id}">Restore</button>
      <button class="btn btn-outline-danger" data-archive-action="permanent-delete" data-id="${e.event_id}" ${hasRegistrationHistory?"disabled":""} title="${hasRegistrationHistory?"Registration and refund history must be preserved":"Permanently delete this archived event"}">Permanently delete</button>
     </div></td>
    </tr>`;
  }).join("");
 }
 renderEventViews();
}
function renderTickets(){
 const filter=($("#ticketEventFilter") as HTMLSelectElement).value;

 const activeEventIds=new Set(events.filter(e=>!e.is_archived).map(e=>e.event_id));
 const filtered=tickets.filter(t=>
  activeEventIds.has(t.event_id)&&(filter==="all"||String(t.event_id)===filter)
 );

 if(!filtered.length){
  ticketRows.innerHTML='<tr><td colspan="6" class="empty-state">No ticket types match this filter.</td></tr>';
  return;
 }

 ticketRows.innerHTML=filtered.map(t=>{
  const ev=events.find(e=>e.event_id===t.event_id);

  return `
   <tr>
    <td>${esc(ev?.title??`Event #${t.event_id}`)}</td>
    <td>
     <strong>${esc(t.ticket_type)}</strong><br>
     <span class="text-secondary">${esc(t.description??"")}</span>
    </td>
    <td>₱${Number(t.price).toFixed(2)}</td>
    <td>${t.quantity_sold} / ${t.quantity_available}</td>
    <td>
     ${t.is_active
      ?'<span class="badge text-bg-success">Active</span>'
      :'<span class="badge text-bg-secondary">Inactive</span>'}
    </td>
    <td>
     <div class="action-buttons">
      <button class="btn btn-outline-secondary" data-ticket-action="edit" data-id="${t.ticket_type_id}">Edit</button>
      <button class="btn btn-outline-warning" data-ticket-action="toggle" data-id="${t.ticket_type_id}" data-active="${t.is_active}">${t.is_active?"Disable":"Enable"}</button>
      <button class="btn btn-outline-danger" data-ticket-action="delete" data-id="${t.ticket_type_id}">Delete</button>
     </div>
    </td>
   </tr>
  `;
 }).join("");
}

function renderRegistrations(){
 const eventFilter=( $("#registrationEventFilter") as HTMLSelectElement).value;
 const searchText=( $("#registrationTableSearch") as HTMLInputElement|null)?.value.trim()??"";
 const statusFilter=( $("#registrationStatusFilter") as HTMLSelectElement|null)?.value??"all";
 const paymentFilter=( $("#registrationPaymentStatusFilter") as HTMLSelectElement|null)?.value??"all";
 const from=( $("#registrationDateFrom") as HTMLInputElement|null)?.value??"";
 const to=( $("#registrationDateTo") as HTMLInputElement|null)?.value??"";
 const filtered=registrations.filter(r=>{
  const event=events.find(e=>e.event_id===r.event_id);
  const customer=customerNames.get(r.customer_id)??`Customer #${r.customer_id}`;
  const displayStatus=r.status==="cancelled"?"cancelled":event&&(event.status==="done"||eventHasEnded(event))?"done":r.status==="upcoming"?"upcoming":r.status;
  const eventDate=String(event?.event_date??manilaDateKey(r.created_at));
  const matchesSearch=matchesTextAndDateSearch(searchText,[r.registration_id,r.confirmation_code,event?.title,r.customer_id,customer,displayStatus,r.payment_status],[eventDate,r.created_at]);
  return (eventFilter==="all"||String(r.event_id)===eventFilter)&&(statusFilter==="all"||displayStatus.toLowerCase()===statusFilter)&&(paymentFilter==="all"||r.payment_status.toLowerCase()===paymentFilter)&&(!from||eventDate>=from)&&(!to||eventDate<=to)&&matchesSearch;
 });

 if(!filtered.length){
  registrationRows.innerHTML='<tr><td colspan="7" class="empty-state">No registrations match these filters.</td></tr>';
  return;
 }

 registrationRows.innerHTML=filtered.map(r=>{
  const ev=events.find(e=>e.event_id===r.event_id);

  return `
   <tr>
    <td>
     #${r.registration_id}<br>
     <span class="text-secondary">${esc(r.confirmation_code??"")}</span>
    </td>
    <td>${esc(ev?.title??`Event #${r.event_id}`)}</td>
    <td>${esc(customerNames.get(r.customer_id)??`Customer #${r.customer_id}`)}</td>
    <td>${r.ticket_qty}</td>
    <td>₱${Number(r.total_price).toFixed(2)}</td>
    <td>
     <span class="badge ${r.payment_status==="paid"?"text-bg-success":r.payment_status==="refunded"?"text-bg-secondary":"text-bg-warning"}">
      ${esc(r.payment_status)}
     </span>
    </td>
    <td>${esc(r.status==="cancelled"?"Cancelled":ev&&(ev.status==="done"||eventHasEnded(ev))?"Done":r.status==="upcoming"?"Upcoming":r.status)}</td>
   </tr>
  `;
 }).join("");
}

$("#openAddEventModal")?.addEventListener("click",()=>{
 const form=$("#eventForm") as HTMLFormElement;
 form.reset();
 applyEventDateMinimums();
 const preview=$("#eventImagePreview");
 if(preview)preview.textContent="Image preview";
 openModal("addEventModal");
});

$("#eventForm")?.addEventListener("submit",async event=>{
 event.preventDefault();
 const form=event.currentTarget as HTMLFormElement;
 const data=new FormData(form);
 const dateMessage=eventDateError(getText(data,"event_date"));
 if(dateMessage){showEventValidation(/already exists/i.test(dateMessage)?"An event already exists on this date":/restaurant is closed/i.test(dateMessage)?"Date is closed":"Invalid event date",dateMessage);return;}
 try{
  const imageInput=$("#eventImage") as HTMLInputElement|null;
  const imageFile=imageInput?.files?.[0];
  if(!imageInput)throw new Error("The event image field is unavailable. Refresh the page and try again.");
  if(!imageFile)throw new Error("Please upload an event image.");
  if(!["image/jpeg","image/png","image/webp"].includes(imageFile.type)||imageFile.size>8*1024*1024)throw new Error("Choose a JPG, PNG, or WebP image up to 8 MB.");
  const ext=imageFile.name.split(".").pop()?.toLowerCase()||"jpg";
  const path=`${Date.now()}-${crypto.randomUUID()}.${ext}`;
  const uploaded=await supabase.storage.from("event-images").upload(path,imageFile,{contentType:imageFile.type});
  if(uploaded.error)throw uploaded.error;
  const image_url=supabase.storage.from("event-images").getPublicUrl(path).data.publicUrl;
  await action({action:"create_event",title:getText(data,"title"),category:getText(data,"category")||"Other",event_date:getText(data,"event_date"),start_time:getText(data,"start_time"),end_time:getText(data,"end_time"),location:getText(data,"location")||"Forkful Pasta Bar",price:Number(data.get("price")||0),price_unit:getText(data,"price_unit"),max_tickets:Number(data.get("max_tickets")),description:getText(data,"description"),image_url});
  closeModal("addEventModal");
  form.reset();
  const preview=$("#eventImagePreview");if(preview)preview.textContent="Image preview";
  msg("Event added successfully.",true);
  await loadAll();
 }catch(error){showEventFormError(error,"Could not add event.");}
});

function fillEditEvent(item:EventRow){
 setField("editEventId",String(item.event_id));setField("editEventTitle",item.title);setField("editEventCategory",item.category??"Other");setField("editEventDate",item.event_date);setField("editEventStartTime",String(item.start_time).slice(0,5));setField("editEventEndTime",String(item.end_time).slice(0,5));setField("editEventLocation",item.location??"Forkful Pasta Bar");setField("editEventPrice",String(item.price));setField("editEventPriceUnit",item.price_unit);setField("editEventCapacity",String(item.max_tickets));setField("editEventDescription",item.description??"");
 applyEventDateMinimums();
 const form=$("#editEventForm") as HTMLFormElement|null;
 if(form)form.noValidate=true; // Existing events may now be inside the new two-day lead time; validate only when the date is changed.
 const file=$("#editEventImage") as HTMLInputElement|null;if(file)file.value="";
 const preview=$("#editEventImagePreview");if(!preview)return;
 preview.replaceChildren();
 if(item.image_url){const img=document.createElement("img");img.src=item.image_url;img.alt=item.title;preview.append(img);}else preview.textContent="No image uploaded yet.";
}

$("#editEventForm")?.addEventListener("submit",async event=>{
 event.preventDefault();
 const form=event.currentTarget as HTMLFormElement;
 const data=new FormData(form);
 const eventId=Number(data.get("event_id"));
 const existing=events.find(item=>item.event_id===eventId);
 const newDate=getText(data,"event_date");
 if(existing&&closedDates.has(newDate)){
  showEventValidation("Date is closed","The restaurant is closed on this date. Choose another date before saving the event.");return;
 }
 if(existing&&newDate!==existing.event_date){
  const dateMessage=eventDateError(newDate,eventId);
  if(dateMessage){showEventValidation(/already exists/i.test(dateMessage)?"An event already exists on this date":/restaurant is closed/i.test(dateMessage)?"Date is closed":"Invalid event date",dateMessage);return;}
 }
 if(!getText(data,"title").trim()||!getText(data,"category").trim()||!newDate||!getText(data,"start_time")||!getText(data,"end_time")||getText(data,"end_time")<=getText(data,"start_time")){
  showEventValidation("Check the event details","Complete the required fields and make sure the end time is later than the start time.");return;
 }
 try{
  const imageInput=$("#editEventImage") as HTMLInputElement|null;
  const imageFile=imageInput?.files?.[0];
  let image_url:string|undefined;
  if(imageFile){if(!["image/jpeg","image/png","image/webp"].includes(imageFile.type)||imageFile.size>8*1024*1024)throw new Error("Choose a JPG, PNG, or WebP image up to 8 MB.");const ext=imageFile.name.split(".").pop()?.toLowerCase()||"jpg";const path=`${Date.now()}-${crypto.randomUUID()}.${ext}`;const uploaded=await supabase.storage.from("event-images").upload(path,imageFile,{contentType:imageFile.type});if(uploaded.error)throw uploaded.error;image_url=supabase.storage.from("event-images").getPublicUrl(path).data.publicUrl;}
  await action({action:"edit_event",event_id:eventId,title:getText(data,"title"),category:getText(data,"category"),event_date:newDate,start_time:getText(data,"start_time"),end_time:getText(data,"end_time"),location:getText(data,"location"),price:Number(data.get("price")),price_unit:getText(data,"price_unit"),max_tickets:Number(data.get("max_tickets")),description:getText(data,"description"),...(image_url?{image_url}:{})});
  closeModal("editEventModal");
  msg("Event details updated.",true);
  await loadAll();
 }catch(error){showEventFormError(error,"Could not update event.");}
});

$("#changeEventStatusForm")?.addEventListener("submit",async event=>{
 event.preventDefault();
 const data=new FormData(event.currentTarget as HTMLFormElement);
 const eventId=Number(data.get("event_id"));
 const status=getText(data,"status");
 try{
  if(status==="cancelled"){
   const {count,error}=await supabase.from("eventregistrationdb").select("registration_id",{count:"exact",head:true}).eq("event_id",eventId).neq("status","cancelled");
   if(error)throw error;
   pendingCancelEvent=events.find(item=>item.event_id===eventId)??null;
   const message=$("#cancelEventConfirmMessage");
   if(message)message.textContent=`Cancel “${pendingCancelEvent?.title??`Event #${eventId}`}”? ${count??0} active registrant(s) will be affected. Paid registrations will be marked refunded for the amount paid, and an email will be sent to each registrant.`;
   closeModal("changeEventStatusModal");
   openModal("cancelEventConfirmModal");
   return;
  }
  await action({action:"set_event_status",event_id:eventId,status});
  closeModal("changeEventStatusModal");
  msg("Event status updated.",true);
  await loadAll();
 }catch(error){showEventFormError(error,"Could not change event status.");}
});

$("#confirmCancelEventButton")?.addEventListener("click",async()=>{
 if(!pendingCancelEvent)return;
 const item=pendingCancelEvent;
 const button=$("#confirmCancelEventButton") as HTMLButtonElement|null;
 if(button)button.disabled=true;
 try{
  const result=await action({action:"cancel_event",event_id:item.event_id});
  closeModal("cancelEventConfirmModal");
  pendingCancelEvent=null;
  const sent=Number(result?.emails_sent??0);
  const failed=Number(result?.email_failures??0);
  const affected=Number(result?.registrants_affected??0);
  if(failed){msg(`Event cancelled; ${affected} registrant(s) affected. ${sent} email(s) sent, ${failed} email(s) could not be sent.`,false);}
  else msg(`Event cancelled successfully. ${affected} registrant(s) affected and ${sent} cancellation email(s) sent.`,true);
  await loadAll();
 }catch(error){showEventFormError(error,"Could not cancel event.");}
 finally{if(button)button.disabled=false;}
});

$("#confirmArchiveEventButton")?.addEventListener("click",async()=>{
 if(!pendingArchiveEvent)return;
 const item=pendingArchiveEvent;
 const button=$("#confirmArchiveEventButton") as HTMLButtonElement|null;
 if(button)button.disabled=true;
 try{
  await action({action:"archive_event",event_id:item.event_id});
  pendingArchiveEvent=null;closeModal("archiveEventModal");
  msg(`“${item.title}” moved to the archive. Its registrations and payment history were preserved.`,true);
  eventListView="archive";await loadAll();
 }catch(error){showEventFormError(error,"Could not archive event.");}
 finally{if(button)button.disabled=false;}
});

$("#confirmPermanentDeleteEventButton")?.addEventListener("click",async()=>{
 if(!pendingPermanentDeleteEvent)return;
 const item=pendingPermanentDeleteEvent;
 const button=$("#confirmPermanentDeleteEventButton") as HTMLButtonElement|null;
 if(button)button.disabled=true;
 try{
  await action({action:"permanently_delete_archived_event",event_id:item.event_id});
  pendingPermanentDeleteEvent=null;closeModal("permanentDeleteEventModal");
  msg(`“${item.title}” was permanently deleted.`,true);await loadAll();
 }catch(error){showEventFormError(error,"Could not permanently delete event.");}
 finally{if(button)button.disabled=false;}
});

eventRows.addEventListener("click",async event=>{
 const button=(event.target as HTMLElement).closest<HTMLButtonElement>("button[data-event-action]");if(!button)return;
 const item=events.find(row=>row.event_id===Number(button.dataset.id));if(!item)return;
 if(item.status==="done"||(item.status!=="cancelled"&&eventHasEnded(item))){renderEvents();return;}
 const kind=button.dataset.eventAction;
 if(kind==="edit"){fillEditEvent(item);openModal("editEventModal");}
 else if(kind==="status"){setField("statusEventId",String(item.event_id));setField("eventStatusSelect",item.status);openModal("changeEventStatusModal");}
 else if(kind==="archive"){
  pendingArchiveEvent=item;
  const {count:totalCount,error:totalError}=await supabase.from("eventregistrationdb").select("registration_id",{count:"exact",head:true}).eq("event_id",item.event_id);
  if(totalError){pendingArchiveEvent=null;msg(`Could not check registrations: ${totalError.message}`);return;}
  const {count:activeCount,error:activeError}=await supabase.from("eventregistrationdb").select("registration_id",{count:"exact",head:true}).eq("event_id",item.event_id).neq("status","cancelled");
  if(activeError){pendingArchiveEvent=null;msg(`Could not check active registrations: ${activeError.message}`);return;}
  const hasUnprocessedRegistrationHistory=(totalCount??0)>0&&item.status!=="cancelled";
  const hasActiveRegistrations=(activeCount??0)>0;
  const mustCancelFirst=hasUnprocessedRegistrationHistory||hasActiveRegistrations;
  const message=$("#archiveEventMessage");
  const confirm=$("#confirmArchiveEventButton") as HTMLButtonElement|null;
  if(message)message.textContent=mustCancelFirst
   ? `“${item.title}” has ${totalCount??0} registration record(s). Cancel the event first so the event-cancellation workflow can process paid-ticket refunds and notify participants. It cannot be archived yet.`
   : `Move “${item.title}” to the archive? It will disappear from customer event listings. All registration, ticket, refund, and email history will be kept.`;
  if(confirm)confirm.disabled=mustCancelFirst;
  openModal("archiveEventModal");
 }
});

archivedEventRows.addEventListener("click",async event=>{
 const button=(event.target as HTMLElement).closest<HTMLButtonElement>("button[data-archive-action]");if(!button)return;
 const item=events.find(row=>row.event_id===Number(button.dataset.id)&&row.is_archived);if(!item)return;
 if(button.dataset.archiveAction==="restore"){
  const accepted=await confirmModal({title:"Restore archived event?",message:`Restore “${item.title}” to the active events list? Its current status and registration history will remain unchanged.`,confirmText:"Restore event"});
  if(!accepted)return;
  try{await action({action:"restore_archived_event",event_id:item.event_id});msg("Event restored to the active list.",true);eventListView="active";await loadAll();}
  catch(error){showEventFormError(error,"Could not restore event.");}
 }else if(button.dataset.archiveAction==="permanent-delete"){
  pendingPermanentDeleteEvent=item;
  const message=$("#permanentDeleteEventMessage");
  if(message)message.textContent=`Permanently delete “${item.title}”? This cannot be undone. The server will block this action if any registrations, issued tickets, or payment history are linked to the event.`;
  openModal("permanentDeleteEventModal");
 }
});

$("#activeEventsViewButton")?.addEventListener("click",()=>{eventListView="active";renderEventViews();});
$("#archivedEventsViewButton")?.addEventListener("click",()=>{eventListView="archive";renderEventViews();});

// FORKFUL: Capture the form before awaiting the Edge Function.
// event.currentTarget becomes null after the asynchronous handler yields.
$("#ticketForm")?.addEventListener("submit",async event=>{
 event.preventDefault();

 const form=event.currentTarget as HTMLFormElement;
 const submitButton=form.querySelector<HTMLButtonElement>('button[type="submit"]');
 const data=new FormData(form);

 if(submitButton?.disabled)return;

 if(submitButton)submitButton.disabled=true;

 try{
  await action({
   action:"create_ticket_type",
   event_id:Number(data.get("event_id")),
   ticket_type:String(data.get("ticket_type")),
   price:Number(data.get("price")),
   quantity_available:Number(data.get("quantity_available")),
   description:String(data.get("description")||"")
  });

  // FORKFUL: Use the saved form reference instead of event.currentTarget.
  form.reset();

  msg("Ticket type created.",true);

  await loadAll();

 }catch(e){
  msg(e instanceof Error?e.message:"Could not create ticket type.");

 }finally{
  if(submitButton)submitButton.disabled=false;
 }
});

ticketRows.addEventListener("click",async event=>{
 const button=(event.target as HTMLElement).closest<HTMLButtonElement>("button[data-ticket-action]");if(!button)return;
 const id=Number(button.dataset.id);const item=tickets.find(ticket=>ticket.ticket_type_id===id);if(!item)return;
 const kind=button.dataset.ticketAction;
 if(kind==="edit"){
  setField("editTicketId",String(item.ticket_type_id));setField("editTicketName",item.ticket_type);setField("editTicketDescription",item.description??"");setField("editTicketPrice",String(item.price));setField("editTicketQuantity",String(item.quantity_available));openModal("editTicketTypeModal");return;
 }
 if(kind==="toggle"){
  const is_active=button.dataset.active!=="true";
  if(!is_active){const confirmed=await confirmModal({title:"Disable ticket type?",message:`Disable “${item.ticket_type}”? Customers will no longer be able to select this ticket type.`,confirmText:"Disable",danger:true});if(!confirmed)return;}
  try{await action({action:"edit_ticket_type",ticket_type_id:id,is_active});msg(is_active?"Ticket type enabled.":"Ticket type disabled.",true);await loadAll();}
  catch(error){msg(error instanceof Error?error.message:"Could not change ticket type status.");}
  return;
 }
 if(kind==="delete"){
  const confirmed=await confirmModal({title:"Delete ticket type?",message:`Delete “${item.ticket_type}”? Ticket types linked to registrations cannot be deleted.`,confirmText:"Delete",danger:true});if(!confirmed)return;
  try{await action({action:"delete_ticket_type",ticket_type_id:id});msg("Ticket type deleted successfully.",true);await loadAll();}
  catch(error){msg(error instanceof Error?error.message:"Could not delete ticket type.");}
 }
});

$("#editTicketTypeForm")?.addEventListener("submit",async event=>{
 event.preventDefault();const data=new FormData(event.currentTarget as HTMLFormElement);
 try{await action({action:"edit_ticket_type",ticket_type_id:Number(data.get("ticket_type_id")),ticket_type:getText(data,"ticket_type"),description:getText(data,"description"),price:Number(data.get("price")),quantity_available:Number(data.get("quantity_available"))});closeModal("editTicketTypeModal");msg("Ticket type updated successfully.",true);await loadAll();}
 catch(error){msg(error instanceof Error?error.message:"Could not update ticket type.");}
});

$("#ticketEventFilter")?.addEventListener("change",renderTickets);
$("#registrationEventFilter")?.addEventListener("change",renderRegistrations);
["eventsTableSearch","eventsTableStatusFilter","eventsTableDateFrom","eventsTableDateTo"].forEach(id=>{const control=document.getElementById(id);control?.addEventListener(control instanceof HTMLInputElement&&control.type==="search"?"input":"change",renderEvents);});
["registrationTableSearch","registrationStatusFilter","registrationPaymentStatusFilter","registrationDateFrom","registrationDateTo"].forEach(id=>{const control=document.getElementById(id);control?.addEventListener(control instanceof HTMLInputElement&&control.type==="search"?"input":"change",renderRegistrations);});
$("#clearEventsTableFilters")?.addEventListener("click",()=>{["eventsTableSearch","eventsTableStatusFilter","eventsTableDateFrom","eventsTableDateTo"].forEach(id=>{const control=document.getElementById(id) as HTMLInputElement|HTMLSelectElement|null;if(control)control.value=id.includes("Status")?"all":"";});renderEvents();});
$("#clearRegistrationTableFilters")?.addEventListener("click",()=>{["registrationTableSearch","registrationStatusFilter","registrationPaymentStatusFilter","registrationDateFrom","registrationDateTo"].forEach(id=>{const control=document.getElementById(id) as HTMLInputElement|HTMLSelectElement|null;if(control)control.value=id.includes("Status")?"all":"";});const eventFilter=$("#registrationEventFilter") as HTMLSelectElement|null;if(eventFilter)eventFilter.value="all";renderRegistrations();});


$("#refreshButton")?.addEventListener("click",()=>loadAll().catch(e=>msg(e.message)));

$("#logoutButton")?.addEventListener("click",async()=>{try{await logoutAdmin();}catch(error){msg(error instanceof Error?error.message:"Unable to sign out.");}});

applyEventDateMinimums();

(async()=>{
 try{
  if(await verifyAdmin())await loadAll();
 }catch(e){
  msg(e instanceof Error?e.message:"Could not load event data.");
 }
})();
// FORKFUL: Preview event images before upload.
for(const [inputId,previewId] of [["eventImage","eventImagePreview"],["editEventImage","editEventImagePreview"]]){
 $("#"+inputId)?.addEventListener("change",()=>{
  const file=($("#"+inputId) as HTMLInputElement).files?.[0];if(!file)return;
  const img=document.createElement("img");img.src=URL.createObjectURL(file);img.alt="Selected event image";$("#"+previewId)!.replaceChildren(img);
 });
}