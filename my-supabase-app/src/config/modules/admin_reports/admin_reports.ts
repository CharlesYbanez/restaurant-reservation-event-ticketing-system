import { showTableSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { logoutAdmin, protectAdminBackForwardCache } from "../shared/adminSession.ts";
import { matchesTextAndDateSearch, manilaDateKey } from "../shared/dateSearch.ts";

protectAdminBackForwardCache();
declare const Chart: any;
type Reservation={reservation_id:number;customer_id:number;reservation_date:string;reservation_time:string;guest_count:number;status:string;time_block?:string|null;seating_area?:string|null;confirmation_code?:string|null;created_at:string};
type Registration={registration_id:number;event_id:number;customer_id:number;ticket_qty:number;total_price:number;status:string;payment_status:string;created_at:string};
type Activity={log_id:number;actor_employee_code:string|null;actor_role:string|null;module:string;action:string;description:string;created_at:string};
type Payment={payment_id:number;payment_type:string;payment_method:string;currency:string;customer_id:number;mobile_last4:string|null;amount:number;reference_number:string|null;reservation_id:number|null;event_registration_id:number|null;details:Record<string,unknown>|null;status:string;refund_status:string|null;refund_amount:number|null;refunded_at:string|null;created_at:string;paid_at:string|null};
const $=<T extends HTMLElement>(s:string)=>document.querySelector<T>(s);
let reservations:Reservation[]=[],registrations:Registration[]=[],activities:Activity[]=[],payments:Payment[]=[],monthlyPayments:Payment[]=[],chartInstances:any[]=[],customerNames=new Map<number,string>();
function dateString(d:Date){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;}
function presetDates(){const preset=($("#periodPreset") as HTMLSelectElement).value;const now=new Date();let start=new Date(now);if(preset==="week"){const day=(now.getDay()+6)%7;start.setDate(now.getDate()-day);}else if(preset==="month"){start=new Date(now.getFullYear(),now.getMonth(),1);}if(preset!=="all"){($("#fromDate") as HTMLInputElement).value=dateString(start);($("#toDate") as HTMLInputElement).value=dateString(now);}else{($("#fromDate") as HTMLInputElement).value="";($("#toDate") as HTMLInputElement).value="";}const custom=preset==="custom";($("#fromDate") as HTMLInputElement).disabled=!custom;($("#toDate") as HTMLInputElement).disabled=!custom;}
function esc(s:string){return s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));}
function setMessage(s:string){$("#pageMessage")!.textContent=s;}
async function verifyAdmin(){
 const {data,error}=await supabase.auth.getUser();
 if(error||!data.user){location.href="../staff_login/staff_login.html";return false;}
 // Existing RPC checks the linked employee, active status, and role in one database request.
 const {data:role,error:roleError}=await supabase.rpc("current_employee_role");
 if(roleError||!role){try{await supabase.functions.invoke("employee-admin",{body:{action:"log_auth_event",auth_action:"logout"}});}catch{} await supabase.auth.signOut();location.href="../staff_login/staff_login.html";return false;}
 const roleName=String(role);
 if(!["Admin","Superadmin"].includes(roleName)){location.href="../staff_dashboard/staff_dashboard.html";return false;}
 $("#currentRole")!.textContent=roleName;return true;
}
let loadSequence=0;
function nextDate(date:string){const d=new Date(`${date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);}
function manilaBoundaryIso(date:string){return new Date(`${date}T00:00:00+08:00`).toISOString();}
const PAYMENT_EXPORT_COLUMNS="payment_id,payment_type,payment_method,currency,customer_id,mobile_last4,amount,reference_number,reservation_id,event_registration_id,details,status,refund_status,refund_amount,refunded_at,created_at,paid_at";
const PAYMENT_PAGE_SIZE=1000;
async function fetchAllPayments(from:string,to:string):Promise<Payment[]>{
 const all:Payment[]=[];
 const startIso=manilaBoundaryIso(from);
 const endIso=manilaBoundaryIso(nextDate(to));
 const filter=`and(created_at.gte.${startIso},created_at.lt.${endIso}),and(paid_at.gte.${startIso},paid_at.lt.${endIso}),and(refunded_at.gte.${startIso},refunded_at.lt.${endIso})`;
 for(let offset=0;;offset+=PAYMENT_PAGE_SIZE){
  const {data,error}=await supabase.from("payments").select(PAYMENT_EXPORT_COLUMNS).or(filter).order("created_at",{ascending:false}).range(offset,offset+PAYMENT_PAGE_SIZE-1);
  if(error)throw new Error(`Payment query: ${error.message}`);
  const page=(data??[]) as Payment[];
  all.push(...page);
  if(page.length<PAYMENT_PAGE_SIZE)break;
 }
 return all;
}
async function fetchAllPaymentsUnfiltered():Promise<Payment[]>{
 const all:Payment[]=[];
 for(let offset=0;;offset+=PAYMENT_PAGE_SIZE){
  const {data,error}=await supabase.from("payments").select(PAYMENT_EXPORT_COLUMNS).order("created_at",{ascending:false}).range(offset,offset+PAYMENT_PAGE_SIZE-1);
  if(error)throw new Error(`Payment query: ${error.message}`);
  const page=(data??[]) as Payment[];
  all.push(...page);
  if(page.length<PAYMENT_PAGE_SIZE)break;
 }
 return all;
}
async function fetchRowsByIds(table:string,columns:string,key:string,ids:number[]):Promise<any[]>{
 const unique=[...new Set(ids.filter(id=>Number.isSafeInteger(id)&&id>0))];
 const rows:any[]=[];
 for(let index=0;index<unique.length;index+=200){
  const {data,error}=await (supabase.from(table as any) as any).select(columns).in(key,unique.slice(index,index+200));
  if(error)throw new Error(`${table} export query: ${error.message}`);
  rows.push(...(data??[]));
 }
 return rows;
}
function excelDateValue(value:string|null|undefined):Date|null{
 if(!value)return null;
 const date=new Date(value);
 return Number.isNaN(date.getTime())?null:date;
}
function excelDateOnlyValue(value:string|null|undefined):Date|null{
 if(!value)return null;
 const parts=String(value).slice(0,10).split("-").map(Number);
 if(parts.length!==3||parts.some(part=>!Number.isFinite(part)))return null;
 return new Date(parts[0],parts[1]-1,parts[2],12,0,0);
}
function formatExcelTime(value:string|null|undefined){
 if(!value)return "";
 const parts=String(value).split(":");
 const date=new Date(2000,0,1,Number(parts[0]??0),Number(parts[1]??0),Number(parts[2]??0));
 return date.toLocaleTimeString("en-PH",{hour:"numeric",minute:"2-digit"});
}
function reportLabel(value:string){
 return String(value??"").replaceAll("_"," ").replace(/\b\w/g,char=>char.toUpperCase());
}
function paymentTypeLabel(value:string){
 if(value==="reservation_downpayment")return "Table Reservation Downpayment";
 if(value.includes("event"))return "Event Ticket Payment";
 return reportLabel(value);
}
function paymentMethodLabel(value:string){
 const normalized=String(value??"").toLowerCase();
 if(normalized==="gcash")return "GCash";
 if(normalized==="maya")return "Maya";
 return reportLabel(value);
}
function detailSummary(details:Record<string,unknown>|null){
 if(!details||typeof details!=="object")return "";
 return Object.entries(details).map(([key,value])=>{
  const label=reportLabel(key);
  const text=typeof value==="string"?value:value===null?"—":typeof value==="object"?JSON.stringify(value):String(value);
  return `${label}: ${text}`;
 }).join("\\n");
}
function excelColumnName(index:number){
 let name="";
 while(index>0){const remainder=(index-1)%26;name=String.fromCharCode(65+remainder)+name;index=Math.floor((index-1)/26);}
 return name;
}
function styleReportSheet(sheet:any,title:string,subtitle:string,headers:string[],rows:any[][],widths:number[],freezeColumns=0){
 const lastColumn=excelColumnName(headers.length);
 sheet.mergeCells(`A1:${lastColumn}1`);
 sheet.getCell("A1").value=title;
 sheet.getCell("A1").font={name:"Aptos Display",size:19,bold:true,color:{argb:"FFFFFFFF"}};
 sheet.getCell("A1").fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF651B1B"}};
 sheet.getCell("A1").alignment={vertical:"middle",horizontal:"left"};
 sheet.getRow(1).height=34;
 sheet.mergeCells(`A2:${lastColumn}2`);
 sheet.getCell("A2").value=subtitle;
 sheet.getCell("A2").font={name:"Aptos",size:10,color:{argb:"FF6B5550"},italic:true};
 sheet.getCell("A2").alignment={vertical:"middle",wrapText:true};
 sheet.getRow(2).height=25;
 sheet.mergeCells(`A4:${lastColumn}4`);
 sheet.getCell("A4").value="Tip: Use the filter arrows in the heading row to find a customer, payment, date, or status.";
 sheet.getCell("A4").font={name:"Aptos",size:9,color:{argb:"FF755C53"}};
 sheet.getCell("A4").fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFF4E8"}};
 sheet.getCell("A4").alignment={vertical:"middle",wrapText:true};
 sheet.getRow(4).height=24;
 sheet.getRow(5).values=headers;
 const header=sheet.getRow(5);
 header.height=38;
 header.eachCell((cell:any)=>{
  cell.font={name:"Aptos",size:10,bold:true,color:{argb:"FFFFFFFF"}};
  cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF8B302B"}};
  cell.alignment={vertical:"middle",horizontal:"center",wrapText:true};
  cell.border={bottom:{style:"medium",color:{argb:"FFC99B59"}}};
 });
 if(rows.length)sheet.addRows(rows);
 for(let column=1;column<=widths.length;column++)sheet.getColumn(column).width=widths[column-1];
 const lastRow=Math.max(5,5+rows.length);
 for(let rowNumber=6;rowNumber<=lastRow;rowNumber++){
  const row=sheet.getRow(rowNumber);
  row.height=30;
  row.eachCell((cell:any)=>{
   cell.font={name:"Aptos",size:10,color:{argb:"FF342523"}};
   cell.alignment={vertical:"top",wrapText:true};
   cell.border={bottom:{style:"hair",color:{argb:"FFE9DED7"}}};
   if(rowNumber%2===1)cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFFAF6"}};
  });
 }
 sheet.autoFilter={from:{row:5,column:1},to:{row:5,column:headers.length}};
 sheet.views=[{state:"frozen",ySplit:5,xSplit:freezeColumns,topLeftCell:`${excelColumnName(freezeColumns+1)}6`}];
 sheet.properties.tabColor={argb:"FF8B302B"};
}
function styleStatusCell(cell:any,value:unknown){
 const status=String(value??"").toLowerCase();
 let color="FFF1E9E3",font="FF6B514A";
 if(status==="paid"){color="FFE4F2E8";font="FF23613B";}
 else if(status==="refunded"||status.includes("refund")){color="FFFFE9D9";font="FF9A4C16";}
 else if(status==="pending"){color="FFFFF2CC";font="FF8A6500";}
 else if(status==="failed"||status==="cancelled"){color="FFFCE4E4";font="FF9B2C2C";}
 cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:color}};
 cell.font={name:"Aptos",size:10,bold:true,color:{argb:font}};
 cell.alignment={vertical:"middle",horizontal:"center",wrapText:true};
}
async function downloadPaymentHistoryExcel(){
 const button=$("#downloadPaymentCsv") as HTMLButtonElement|null;
 if(!button)return;
 const {from,to}=getRange();
 const allRecords=($("#periodPreset") as HTMLSelectElement).value==="all";
 if(!allRecords&&(!from||!to||from>to)){setMessage("Choose a valid date range before downloading the report.");return;}
 const originalText=button.innerHTML;
 button.disabled=true;button.innerHTML='<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing Excel…';
 try{
  // Fetch the selected date range independently of the 150-row on-screen table limit.
  const exportPayments=allRecords?await fetchAllPaymentsUnfiltered():await fetchAllPayments(from,to);
  if(!exportPayments.length){setMessage("There are no payment records to export for the selected date range.");return;}
  const reservationIds=exportPayments.map(payment=>payment.reservation_id??0).filter(Boolean);
  const registrationIds=exportPayments.map(payment=>payment.event_registration_id??0).filter(Boolean);
  const [reservationRows,registrationRows]=await Promise.all([
   fetchRowsByIds("tablereservationdb","reservation_id,customer_id,reservation_date,reservation_time,time_block,guest_count,seating_area,status","reservation_id",reservationIds),
   fetchRowsByIds("eventregistrationdb","registration_id,event_id,customer_id,ticket_qty,total_price,status,payment_status,ticket_type_id","registration_id",registrationIds)
  ]);
  const reservationOrderRows=await fetchRowsByIds("reservation_orders","reservation_order_id,reservation_id,order_total,reservation_fee,balance_due","reservation_id",reservationIds);
  const orderIds=reservationOrderRows.map(row=>Number(row.reservation_order_id));
  const [itemRows,eventRows,ticketRows]=await Promise.all([
   fetchRowsByIds("reservation_order_items","reservation_order_item_id,reservation_order_id,item_name,quantity,unit_price,line_total","reservation_order_id",orderIds),
   fetchRowsByIds("restauranteventsdb","event_id,title,event_date,start_time,end_time,location","event_id",registrationRows.map(row=>Number(row.event_id))),
   fetchRowsByIds("ticketsdb","ticket_type_id,ticket_type,description,price","ticket_type_id",registrationRows.map(row=>Number(row.ticket_type_id)).filter(Boolean))
  ]);
  const customerIds=[...exportPayments.map(payment=>payment.customer_id),...reservationRows.map(row=>Number(row.customer_id)),...registrationRows.map(row=>Number(row.customer_id))];
  const customerRows=await fetchRowsByIds("customeraccountdb","customer_id,first_name,last_name,email,phone","customer_id",customerIds);
  const reservationMap=new Map<number,any>(reservationRows.map(row=>[Number(row.reservation_id),row]));
  const registrationMap=new Map<number,any>(registrationRows.map(row=>[Number(row.registration_id),row]));
  const orderMap=new Map<number,any>(reservationOrderRows.map(row=>[Number(row.reservation_id),row]));
  const eventMap=new Map<number,any>(eventRows.map(row=>[Number(row.event_id),row]));
  const ticketMap=new Map<number,any>(ticketRows.map(row=>[Number(row.ticket_type_id),row]));
  const customerMap=new Map<number,any>(customerRows.map(row=>[Number(row.customer_id),row]));
  const itemsByOrder=new Map<number,any[]>();
  itemRows.forEach(item=>{const key=Number(item.reservation_order_id);const list=itemsByOrder.get(key)??[];list.push(item);itemsByOrder.set(key,list);});
  itemsByOrder.forEach(items=>items.sort((a,b)=>Number(a.reservation_order_item_id)-Number(b.reservation_order_item_id)));

  const contextRows=exportPayments.map(payment=>{
   const customer=customerMap.get(Number(payment.customer_id));
   const customerName=[customer?.first_name,customer?.last_name].filter(Boolean).join(" ")||`Customer #${payment.customer_id}`;
   const reservation=payment.reservation_id?reservationMap.get(Number(payment.reservation_id)):null;
   const order=reservation?orderMap.get(Number(reservation.reservation_id)):null;
   const orderItems=order?(itemsByOrder.get(Number(order.reservation_order_id))??[]):[];
   const registration=payment.event_registration_id?registrationMap.get(Number(payment.event_registration_id)):null;
   const event=registration?eventMap.get(Number(registration.event_id)):null;
   const ticket=registration?.ticket_type_id?ticketMap.get(Number(registration.ticket_type_id)):null;
   return {payment,customer,customerName,reservation,order,orderItems,registration,event,ticket};
  });
  const mainHeaders=["Payment Reference","Payment Date","Customer","Email","Payment For","Payment Method","Payment Status","Amount","Refund Status","Refund Amount","Refund Date","Reservation / Event","Related Date","Contact Number","Payment ID"];
  const mainRows=contextRows.map(({payment,customer,customerName,reservation,event})=>[
   payment.reference_number??`PAY-${payment.payment_id}`,
   excelDateValue(payment.paid_at??payment.created_at),
   customerName,customer?.email??"",
   paymentTypeLabel(payment.payment_type),paymentMethodLabel(payment.payment_method),reportLabel(payment.status),Number(payment.amount??0),
   payment.refund_status?reportLabel(payment.refund_status):"",payment.refund_amount==null?null:Number(payment.refund_amount),excelDateValue(payment.refunded_at),
   reservation?`Reservation #${reservation.reservation_id}`:event?.title??"—",
   excelDateOnlyValue(reservation?.reservation_date??event?.event_date),customer?.phone??(payment.mobile_last4?`Ending in ${payment.mobile_last4}`:""),payment.payment_id
  ]);
  const detailHeaders=["Payment ID","Payment Reference","Payment Type","Payment Method","Currency","Payment Amount","Payment Status","Refund Status","Refund Amount","Refunded At","Created At","Paid At","Customer ID","Customer Name","Customer Email","Customer Phone","Reservation ID","Reservation Date","Reservation Time","Time Block","Guest Count","Seating Area","Reservation Status","Pre-order Items","Order Total","Reservation Fee","Remaining Balance","Event Registration ID","Event Name","Event Date","Event Start Time","Event End Time","Event Location","Ticket Type","Ticket Quantity","Registration Total","Registration Status","Registration Payment Status","Payment Details"];
  const detailRows=contextRows.map(({payment,customer,customerName,reservation,order,orderItems,registration,event,ticket})=>[
   payment.payment_id,payment.reference_number??`PAY-${payment.payment_id}`,paymentTypeLabel(payment.payment_type),paymentMethodLabel(payment.payment_method),payment.currency,Number(payment.amount??0),reportLabel(payment.status),payment.refund_status?reportLabel(payment.refund_status):"",payment.refund_amount==null?null:Number(payment.refund_amount),excelDateValue(payment.refunded_at),excelDateValue(payment.created_at),excelDateValue(payment.paid_at),payment.customer_id,customerName,customer?.email??"",customer?.phone??"",
   reservation?.reservation_id??null,excelDateOnlyValue(reservation?.reservation_date),reservation?formatExcelTime(reservation.reservation_time):"",reservation?.time_block?reportLabel(reservation.time_block):"",reservation?.guest_count??null,reservation?(reservation.seating_area==="alfresco"?"Alfresco":"Dine Inside"):"",reservation?.status?reportLabel(reservation.status):"",
   orderItems.length?orderItems.map(item=>`${item.item_name} × ${item.quantity} | ${money(item.unit_price)} each | ${money(item.line_total)} total`).join("\\n"):reservation?"No pre-order items":"",
   order?Number(order.order_total):null,order?Number(order.reservation_fee):null,order?Number(order.balance_due):null,
   registration?.registration_id??null,event?.title??"",excelDateOnlyValue(event?.event_date),event?formatExcelTime(event.start_time):"",event?formatExcelTime(event.end_time):"",event?.location??"",ticket?.ticket_type??"",registration?.ticket_qty??null,registration?Number(registration.total_price):null,registration?.status?reportLabel(registration.status):"",registration?.payment_status?reportLabel(registration.payment_status):"",detailSummary(payment.details)
  ]);
  const preOrderRows:any[][]=[];
  contextRows.forEach(({payment,customerName,reservation,orderItems})=>{
   orderItems.forEach(item=>preOrderRows.push([
    payment.reference_number??`PAY-${payment.payment_id}`,payment.payment_id,customerName,excelDateOnlyValue(reservation?.reservation_date),String(item.item_name??""),Number(item.quantity??0),Number(item.unit_price??0),Number(item.line_total??0)
   ]));
  });

  const {default:ExcelJS}=await import("exceljs");
  const workbook=new ExcelJS.Workbook();
  workbook.creator="Forkful Pasta Bar";
  workbook.subject="Payment history report";
  workbook.title="Forkful Payment Report";
  workbook.company="Forkful Pasta Bar";
  workbook.created=new Date();
  workbook.modified=new Date();

  // Owner-friendly first page: totals and short instructions, without requiring Excel knowledge.
  const overview=workbook.addWorksheet("Overview",{properties:{tabColor:{argb:"FFC99B59"}}});
  overview.columns=[{width:18},{width:18},{width:18},{width:18},{width:18},{width:18},{width:18},{width:18},{width:18}];
  overview.mergeCells("A1:I1");overview.getCell("A1").value="FORKFUL PASTA BAR | PAYMENT REPORT";
  overview.getCell("A1").font={name:"Aptos Display",size:20,bold:true,color:{argb:"FFFFFFFF"}};
  overview.getCell("A1").fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF651B1B"}};overview.getCell("A1").alignment={vertical:"middle"};overview.getRow(1).height=42;
  overview.mergeCells("A2:I2");overview.getCell("A2").value=`Payment activity from ${from} to ${to}  |  Prepared ${new Date().toLocaleString("en-PH",{timeZone:"Asia/Manila"})}`;
  overview.getCell("A2").font={name:"Aptos",size:10,color:{argb:"FF6B5550"}};overview.getCell("A2").alignment={vertical:"middle"};overview.getRow(2).height=26;
  const historyLastRow=Math.max(6,5+mainRows.length);
  const statusRange=`'Payment History'!$G$6:$G$${historyLastRow}`;
  const amountRange=`'Payment History'!$H$6:$H$${historyLastRow}`;
  const refundRange=`'Payment History'!$J$6:$J$${historyLastRow}`;
  const referenceRange=`'Payment History'!$A$6:$A$${historyLastRow}`;
  const cards=[
   {label:"PAYMENT RECORDS",labelRange:"A4:B4",valueRange:"A5:B6",formula:`COUNTA(${referenceRange})`,result:exportPayments.length,format:"#,##0"},
   {label:"PAID PAYMENTS",labelRange:"C4:D4",valueRange:"C5:D6",formula:`COUNTIF(${statusRange},\"Paid\")`,result:exportPayments.filter(payment=>payment.status.toLowerCase()==="paid").length,format:"#,##0"},
   {label:"AMOUNT COLLECTED",labelRange:"E4:F4",valueRange:"E5:F6",formula:`SUMIF(${statusRange},\"Paid\",${amountRange})`,result:exportPayments.filter(payment=>payment.status.toLowerCase()==="paid").reduce((sum,payment)=>sum+Number(payment.amount??0),0),format:'₱#,##0.00;[Red](₱#,##0.00);-'},
   {label:"REFUNDS RECORDED",labelRange:"G4:I4",valueRange:"G5:I6",formula:`SUM(${refundRange})`,result:exportPayments.reduce((sum,payment)=>sum+Number(payment.refund_amount??0),0),format:'₱#,##0.00;[Red](₱#,##0.00);-'}
  ];
  cards.forEach(card=>{
   overview.mergeCells(card.labelRange);overview.mergeCells(card.valueRange);
   const label=overview.getCell(card.labelRange.split(":")[0]);label.value=card.label;label.font={name:"Aptos",size:9,bold:true,color:{argb:"FFFFFFFF"}};label.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF8B302B"}};label.alignment={horizontal:"center",vertical:"middle"};
   const value=overview.getCell(card.valueRange.split(":")[0]);value.value={formula:card.formula,result:card.result};value.font={name:"Aptos Display",size:19,bold:true,color:{argb:"FF471B1B"}};value.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFF4E8"}};value.alignment={horizontal:"center",vertical:"middle"};value.numFmt=card.format;
  });
  overview.getRow(4).height=24;overview.getRow(5).height=30;overview.getRow(6).height=22;
  overview.mergeCells("A8:D8");overview.getCell("A8").value="PAYMENT STATUS BREAKDOWN";overview.getCell("A8").font={name:"Aptos",size:11,bold:true,color:{argb:"FFFFFFFF"}};overview.getCell("A8").fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF651B1B"}};
  overview.getRow(9).values=["Status","Number of Records","Payment Amount","Refund Amount"];
  overview.getRow(9).eachCell((cell:any)=>{cell.font={name:"Aptos",size:10,bold:true,color:{argb:"FFFFFFFF"}};cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF8B302B"}};cell.alignment={horizontal:"center",vertical:"middle",wrapText:true};});
  const statuses=["Paid","Refunded","Pending","Failed","Cancelled"];
  statuses.forEach((status,index)=>{
   const rowNumber=10+index;overview.getCell(`A${rowNumber}`).value=status;
   overview.getCell(`B${rowNumber}`).value={formula:`COUNTIF(${statusRange},A${rowNumber})`,result:exportPayments.filter(payment=>payment.status.toLowerCase()===status.toLowerCase()).length};
   overview.getCell(`C${rowNumber}`).value={formula:`SUMIF(${statusRange},A${rowNumber},${amountRange})`,result:exportPayments.filter(payment=>payment.status.toLowerCase()===status.toLowerCase()).reduce((sum,payment)=>sum+Number(payment.amount??0),0)};
   overview.getCell(`D${rowNumber}`).value={formula:`SUMIF(${statusRange},A${rowNumber},${refundRange})`,result:exportPayments.filter(payment=>payment.status.toLowerCase()===status.toLowerCase()).reduce((sum,payment)=>sum+Number(payment.refund_amount??0),0)};
   overview.getCell(`C${rowNumber}`).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';overview.getCell(`D${rowNumber}`).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';
   for(let column=1;column<=4;column++){const cell=overview.getCell(rowNumber,column);cell.font={name:"Aptos",size:10,color:{argb:"FF342523"}};cell.alignment={vertical:"middle"};if(rowNumber%2===0)cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFFAF6"}};}
  });
  overview.mergeCells("F8:I8");overview.getCell("F8").value="PAYMENT TYPE BREAKDOWN";overview.getCell("F8").font={name:"Aptos",size:11,bold:true,color:{argb:"FFFFFFFF"}};overview.getCell("F8").fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF651B1B"}};
  overview.getRow(9).getCell(6).value="Payment Type";overview.getRow(9).getCell(7).value="Records";overview.getRow(9).getCell(8).value="Amount";overview.getRow(9).getCell(9).value="Refunds";
  [6,7,8,9].forEach(column=>{const cell=overview.getCell(9,column);cell.font={name:"Aptos",size:10,bold:true,color:{argb:"FFFFFFFF"}};cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF8B302B"}};cell.alignment={horizontal:"center",vertical:"middle",wrapText:true};});
  const paymentTypes=["Table Reservation Downpayment","Event Ticket Payment"];
  paymentTypes.forEach((type,index)=>{
   const rowNumber=10+index;overview.getCell(rowNumber,6).value=type;
   overview.getCell(rowNumber,7).value={formula:`COUNTIF('Payment History'!$E$6:$E$${historyLastRow},F${rowNumber})`,result:contextRows.filter(context=>paymentTypeLabel(context.payment.payment_type)===type).length};
   overview.getCell(rowNumber,8).value={formula:`SUMIF('Payment History'!$E$6:$E$${historyLastRow},F${rowNumber},${amountRange})`,result:contextRows.filter(context=>paymentTypeLabel(context.payment.payment_type)===type).reduce((sum,context)=>sum+Number(context.payment.amount??0),0)};
   overview.getCell(rowNumber,9).value={formula:`SUMIF('Payment History'!$E$6:$E$${historyLastRow},F${rowNumber},${refundRange})`,result:contextRows.filter(context=>paymentTypeLabel(context.payment.payment_type)===type).reduce((sum,context)=>sum+Number(context.payment.refund_amount??0),0)};
   overview.getCell(rowNumber,8).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';overview.getCell(rowNumber,9).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';
   for(let column=6;column<=9;column++){const cell=overview.getCell(rowNumber,column);cell.font={name:"Aptos",size:10,color:{argb:"FF342523"}};cell.alignment={vertical:"middle",wrapText:true};if(rowNumber%2===0)cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFFAF6"}};}
  });
  overview.mergeCells("A17:I17");overview.getCell("A17").value="HOW TO USE THIS WORKBOOK";overview.getCell("A17").font={name:"Aptos",size:11,bold:true,color:{argb:"FFFFFFFF"}};overview.getCell("A17").fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF651B1B"}};
  const guide=[
   ["1. Start here","This Overview page shows the key totals for the selected reporting period."],
   ["2. Payment History","Use the filter arrows in the header to find a payment by customer, reference, type, date, or status."],
   ["3. Payment Details","This page contains the full information behind each payment, including reservation and event details."],
   ["4. Pre-order Items","This page lists each ordered menu item on its own row, with quantity and price."],
   ["Refund note","Forkful records mock refunds in this system. This report records the refund amount but does not itself transfer money to a wallet or bank account."]
  ];
  guide.forEach((item,index)=>{
   const row=18+index;overview.mergeCells(`A${row}:C${row}`);overview.mergeCells(`D${row}:I${row}`);overview.getCell(`A${row}`).value=item[0];overview.getCell(`D${row}`).value=item[1];overview.getCell(`A${row}`).font={name:"Aptos",size:10,bold:true,color:{argb:"FF651B1B"}};overview.getCell(`D${row}`).font={name:"Aptos",size:10,color:{argb:"FF4B3935"}};overview.getCell(`A${row}`).alignment={vertical:"middle",wrapText:true};overview.getCell(`D${row}`).alignment={vertical:"middle",wrapText:true};if(index%2===0){overview.getCell(`A${row}`).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFF4E8"}};overview.getCell(`D${row}`).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFF4E8"}};}overview.getRow(row).height=index===4?36:29;
  });
  overview.views=[{state:"frozen",ySplit:2}];
  overview.pageSetup={orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:1};

  const history=workbook.addWorksheet("Payment History");
  styleReportSheet(history,"PAYMENT HISTORY",`Easy-to-read payment list | ${from} to ${to} | ${exportPayments.length} payment record(s)`,mainHeaders,mainRows,[24,21,25,31,29,17,16,16,18,16,21,29,18,22,14]);
  history.getColumn(2).numFmt="dd mmm yyyy, hh:mm";history.getColumn(8).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';history.getColumn(10).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';history.getColumn(11).numFmt="dd mmm yyyy, hh:mm";history.getColumn(13).numFmt="dd mmm yyyy";
  for(let row=6;row<=5+mainRows.length;row++)styleStatusCell(history.getCell(row,7),history.getCell(row,7).value);
  history.pageSetup={orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0};
  history.headerFooter={oddFooter:"&BForkful Pasta Bar | Payment History&B  Page &P of &N"};

  const details=workbook.addWorksheet("Payment Details");
  styleReportSheet(details,"FULL PAYMENT DETAILS","Complete record contents, including linked customer, reservation, pre-order, event, ticket, and payment information.",detailHeaders,detailRows,[13,23,28,16,10,16,16,18,16,21,21,21,13,25,31,21,14,16,16,14,13,15,17,48,16,16,16,19,28,16,16,16,26,21,14,16,17,20,44],2);
  [6,9,25,26,27,36].forEach(column=>details.getColumn(column).numFmt='₱#,##0.00;[Red](₱#,##0.00);-');
  [10,11,12].forEach(column=>details.getColumn(column).numFmt="dd mmm yyyy, hh:mm");
  [18,30].forEach(column=>details.getColumn(column).numFmt="dd mmm yyyy");
  for(let row=6;row<=5+detailRows.length;row++){
   styleStatusCell(details.getCell(row,7),details.getCell(row,7).value);
   details.getRow(row).height=42;
  }
  details.pageSetup={orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0};

  const itemHeaders=["Payment Reference","Payment ID","Customer","Reservation Date","Menu Item","Quantity","Unit Price","Line Total"];
  const itemsSheet=workbook.addWorksheet("Pre-order Items");
  const visibleItemRows=preOrderRows.length?preOrderRows:[["No pre-order item records","","","","","","",""]];
  styleReportSheet(itemsSheet,"PRE-ORDER ITEM DETAILS","One row per menu item, connected to its payment reference and reservation.",itemHeaders,visibleItemRows,[24,14,26,18,32,13,16,16],1);
  itemsSheet.getColumn(4).numFmt="dd mmm yyyy";itemsSheet.getColumn(7).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';itemsSheet.getColumn(8).numFmt='₱#,##0.00;[Red](₱#,##0.00);-';
  for(let row=6;row<=5+visibleItemRows.length;row++){itemsSheet.getRow(row).height=26;}
  itemsSheet.pageSetup={orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0};

  const buffer=await workbook.xlsx.writeBuffer();
  const blob=new Blob([buffer as BlobPart],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;link.download=`Forkful_Payment_Report_${from}_to_${to}.xlsx`;
  document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1500);
  setMessage(`Downloaded an organized Excel report with ${exportPayments.length} payment record(s), linked payment details, and ${preOrderRows.length} pre-order item row(s).`);
 }catch(error){
  setMessage(error instanceof Error?`Excel export failed: ${error.message}`:"Excel export failed. Please try again.");
 }finally{
  button.disabled=false;button.innerHTML=originalText;
 }
}
async function loadData(){
 const {from,to}=getRange();
 const allRecords=($("#periodPreset") as HTMLSelectElement).value==="all";
 if(!allRecords&&(!from||!to||from>to)){setMessage("Choose a valid date range.");return;}
 [$("#paymentRows"), $("#reservationRows"), $("#recentActivityRows")].forEach(body => { if (body) showTableSkeleton(body as HTMLElement, body.id === "paymentRows" ? 9 : 6, 4); });
 const sequence=++loadSequence;
 setMessage("Loading report data for the selected date range…");
  const reportYear=new Date().getFullYear();
  const yearStart=`${reportYear}-01-01T00:00:00+08:00`;
  const nextYearStart=`${reportYear+1}-01-01T00:00:00+08:00`;
  const [res,regs,logs,employees,paymentResult,monthlyPaymentResult]=await Promise.all([
   // Filter in Postgres instead of transferring up to 5,000 rows and filtering them in the browser.
   (()=>{let q=supabase.from("tablereservationdb").select("reservation_id,customer_id,reservation_date,reservation_time,guest_count,status,time_block,seating_area,confirmation_code,created_at");if(!allRecords)q=q.gte("reservation_date",from).lte("reservation_date",to);return q.order("reservation_date",{ascending:false});})(),
   // Use a half-open timestamp range so the complete end date is included.
   (()=>{let q=supabase.from("eventregistrationdb").select("registration_id,event_id,customer_id,ticket_qty,total_price,status,payment_status,created_at");if(!allRecords)q=q.gte("created_at",manilaBoundaryIso(from)).lt("created_at",manilaBoundaryIso(nextDate(to)));return q.order("created_at",{ascending:false});})(),
   supabase.from("activitylogdb").select("log_id,actor_employee_code,actor_role,module,action,description,created_at").order("created_at",{ascending:false}).limit(15),
   // Head-only exact count avoids transferring every employee ID just to count active employees.
   supabase.from("employeedb").select("employee_id",{count:"exact",head:true}).eq("is_active",true),
   allRecords?fetchAllPaymentsUnfiltered():fetchAllPayments(from,to),
   supabase.from("payments").select("payment_id,payment_type,amount,reference_number,status,refund_status,refund_amount,refunded_at,created_at,paid_at").eq("status","paid").gte("paid_at",yearStart).lt("paid_at",nextYearStart).order("paid_at",{ascending:true}),
  ]);
 if(sequence!==loadSequence)return;
 if(res.error)throw new Error(`Reservation query: ${res.error.message}`);if(regs.error)throw new Error(`Registration query: ${regs.error.message}`);if(logs.error)throw new Error(`Activity query: ${logs.error.message}`);if(employees.error)throw new Error(`Employee query: ${employees.error.message}`);if(monthlyPaymentResult.error)throw new Error(`Monthly payment query: ${monthlyPaymentResult.error.message}`);
 [$("#paymentRows"), $("#reservationRows"), $("#recentActivityRows")].forEach(body => finishSkeleton(body as HTMLElement | null));
 reservations=(res.data??[]) as Reservation[];registrations=(regs.data??[]) as Registration[];activities=(logs.data??[]) as Activity[];payments=paymentResult as Payment[];monthlyPayments=(monthlyPaymentResult.data??[]) as Payment[];
 const visibleCustomerIds=[...new Set([...reservations.map(row=>Number(row.customer_id)),...payments.map(row=>Number(row.customer_id))].filter(id=>Number.isSafeInteger(id)&&id>0))];
 const customers=await fetchRowsByIds("customeraccountdb","customer_id,first_name,last_name,email","customer_id",visibleCustomerIds);
 customerNames=new Map(customers.map((row:any)=>[Number(row.customer_id),[row.first_name,row.last_name].filter(Boolean).join(" ")||row.email||`Customer #${row.customer_id}`]));
 setLoadedText($("#activeEmployees"),String(employees.count??0));
 setMessage("");render();
}
function clearReportSkeletons(){
 ["#totalReservations", "#pendingReservations", "#eventRegistrations", "#paidRevenue", "#refundedRevenue", "#activeCustomers", "#activeEmployees"].forEach(selector => {
  const element = $(selector);
  if (element?.classList.contains("skeleton")) setLoadedText(element, "Unavailable");
 });
 const tables = [["#paymentRows", 9], ["#reservationRows", 6], ["#recentActivityRows", 6]] as const;
 tables.forEach(([selector, columns]) => {
  const body = $(selector);
  finishSkeleton(body as HTMLElement | null);
  if (body?.querySelector(".skeleton")) body.innerHTML = `<tr><td colspan="${columns}" class="empty-state">Report data could not be loaded.</td></tr>`;
 });
}
function getRange(){return {from:($("#fromDate") as HTMLInputElement).value,to:($("#toDate") as HTMLInputElement).value};}
function money(value:unknown){return `₱${Number(value??0).toLocaleString("en-PH",{minimumFractionDigits:2,maximumFractionDigits:2})}`;}
function detailText(id:string,value:unknown){const element=$(`#${id}`);if(element)element.textContent=String(value??"—");}
function closePaymentDetails(){const modal=$("#paymentDetailsModal");if(modal){modal.hidden=true;modal.setAttribute("aria-hidden","true");}}
async function openPaymentDetails(paymentId:number){
 const modal=$("#paymentDetailsModal");const message=$("#paymentDetailsMessage");const content=$("#paymentDetailsContent");
 if(!modal||!message||!content)return;
 modal.hidden=false;modal.setAttribute("aria-hidden","false");message.textContent="Loading reservation and order details…";message.hidden=false;content.hidden=true;
 const {data:payment,error:paymentError}=await supabase.from("payments").select("payment_id,payment_type,reservation_id").eq("payment_id",paymentId).maybeSingle();
 if(paymentError)throw new Error(paymentError.message);
 if(!payment||payment.payment_type!=="reservation_downpayment"||!payment.reservation_id){message.textContent="This payment is not linked to a table reservation.";return;}
 const {data:reservation,error:reservationError}=await supabase.from("tablereservationdb")
  .select("reservation_id,reservation_date,reservation_time,time_block,guest_count,seating_area,status,customeraccountdb(first_name,last_name,email)")
  .eq("reservation_id",payment.reservation_id).maybeSingle();
 if(reservationError)throw new Error(reservationError.message);
 if(!reservation){message.textContent="The linked reservation could not be found.";return;}
 const customer=Array.isArray(reservation.customeraccountdb)?reservation.customeraccountdb[0]:reservation.customeraccountdb;
 detailText("paymentDetailCustomer",[customer?.first_name,customer?.last_name].filter(Boolean).join(" ")||customer?.email||"Forkful Guest");
 detailText("paymentDetailGuests",`${reservation.guest_count} ${Number(reservation.guest_count)===1?"guest":"guests"}`);
 detailText("paymentDetailDate",new Date(`${reservation.reservation_date}T12:00:00+08:00`).toLocaleDateString("en-PH",{timeZone:"Asia/Manila",dateStyle:"long"}));
 detailText("paymentDetailBlock",reservation.time_block??"—");
 detailText("paymentDetailTime",new Date(`2000-01-01T${String(reservation.reservation_time).slice(0,8)}`).toLocaleTimeString("en-PH",{hour:"numeric",minute:"2-digit"}));
 detailText("paymentDetailSeating",reservation.seating_area==="alfresco"?"Alfresco":"Dine Inside");
 detailText("paymentDetailStatus",reservation.status);
 const {data:order,error:orderError}=await supabase.from("reservation_orders").select("reservation_order_id,order_total,reservation_fee,balance_due").eq("reservation_id",reservation.reservation_id).maybeSingle();
 if(orderError)throw new Error(orderError.message);
 const itemsContainer=$("#paymentDetailItems");
 if(!order){if(itemsContainer)itemsContainer.textContent="No pre-order.";detailText("paymentDetailOrderTotal","—");detailText("paymentDetailFee","—");detailText("paymentDetailBalance","—");}
 else{
  const {data:items,error:itemError}=await supabase.from("reservation_order_items").select("item_name,quantity,unit_price,line_total").eq("reservation_order_id",order.reservation_order_id).order("reservation_order_item_id",{ascending:true});
  if(itemError)throw new Error(itemError.message);
  if(itemsContainer)itemsContainer.innerHTML=(items??[]).length?`<div class="payment-detail-item-head"><span>Item</span><span>Qty</span><span>Unit Price</span><span>Subtotal</span></div>`+(items??[]).map((item:any)=>`<div class="payment-detail-item-row"><span>${esc(String(item.item_name))}</span><span>${Number(item.quantity)}</span><span>${money(item.unit_price)}</span><span>${money(item.line_total)}</span></div>`).join(""):`<p>No pre-order items.</p>`;
  detailText("paymentDetailOrderTotal",money(order.order_total));detailText("paymentDetailFee",money(order.reservation_fee));detailText("paymentDetailBalance",money(order.balance_due));
 }
 message.hidden=true;content.hidden=false;
}

function inRange(date:string,from:string,to:string){return (!from||date>=from)&&(!to||date<=to);}
function filteredReservations(){const {from,to}=getRange();return reservations.filter(r=>inRange(r.reservation_date,from,to));}
function filteredRegistrations(){const {from,to}=getRange();return registrations.filter(r=>inRange(manilaDateKey(r.created_at),from,to));}
function tableDateMatch(date:string,from:string,to:string){return (!from||date>=from)&&(!to||date<=to);}
function tableFilteredReservations(rows:Reservation[]){
 const searchText=( $("#reservationTableSearch") as HTMLInputElement|null)?.value.trim()??"";
 const status=( $("#reservationStatusTableFilter") as HTMLSelectElement|null)?.value??"all";
 const from=( $("#reservationDateFrom") as HTMLInputElement|null)?.value??"";
 const to=( $("#reservationDateTo") as HTMLInputElement|null)?.value??"";
 return rows.filter(r=>{const name=customerNames.get(r.customer_id)??`Customer #${r.customer_id}`;return (status==="all"||r.status.toLowerCase()===status)&&tableDateMatch(r.reservation_date,from,to)&&matchesTextAndDateSearch(searchText,[r.reservation_id,r.confirmation_code,r.customer_id,name,r.status],[r.reservation_date]);});
}
function tableFilteredPayments(rows:Payment[]){
 const searchText=( $("#paymentTableSearch") as HTMLInputElement|null)?.value.trim()??"";
 const status=( $("#paymentStatusFilter") as HTMLSelectElement|null)?.value??"all";
 const method=( $("#paymentMethodFilter") as HTMLSelectElement|null)?.value??"all";
 const from=( $("#paymentDateFrom") as HTMLInputElement|null)?.value??"";
 const to=( $("#paymentDateTo") as HTMLInputElement|null)?.value??"";
 return rows.filter(p=>{
  const name=customerNames.get(p.customer_id)??`Customer #${p.customer_id}`;
  const reservation=p.reservation_id?reservations.find(r=>r.reservation_id===p.reservation_id):undefined;
  const matchesSearch=matchesTextAndDateSearch(searchText,
   [p.payment_id,`PAY-${p.payment_id}`,p.reference_number,p.payment_type,p.payment_method,name,reservation?.confirmation_code,detailSummary(p.details),p.status],
   [p.created_at,p.paid_at,p.refunded_at]);
  return (status==="all"||p.status.toLowerCase()===status)&&(method==="all"||p.payment_method.toLowerCase()===method)&&tableDateMatch(manilaDateKey(p.created_at),from,to)&&matchesSearch;
 });
}
function render(){
 const res=filteredReservations(),regs=filteredRegistrations();const {from,to}=getRange();const allRecords=( $("#periodPreset") as HTMLSelectElement).value==="all";
 const paid=payments.filter(p=>p.status==="paid"&&!!p.paid_at&&(allRecords||inRange(manilaDateKey(p.paid_at),from,to)));
 const refunded=payments.filter(p=>p.status==="refunded"&&!!p.refunded_at&&(allRecords||inRange(manilaDateKey(p.refunded_at),from,to)));
 const activeCustomerIds=new Set<number>();res.forEach(r=>activeCustomerIds.add(r.customer_id));regs.forEach(r=>activeCustomerIds.add(r.customer_id));
 setLoadedText($("#totalReservations"),String(res.length));setLoadedText($("#pendingReservations"),String(res.filter(r=>r.status==="pending").length));setLoadedText($("#eventRegistrations"),String(regs.length));
 setLoadedText($("#paidRevenue"),money(paid.reduce((sum,p)=>sum+Number(p.amount||0),0)));setLoadedText($("#refundedRevenue"),money(refunded.reduce((sum,p)=>sum+Number(p.refund_amount??p.amount??0),0)));setLoadedText($("#activeCustomers"),String(activeCustomerIds.size));
 const statuses=new Map<string,number>();res.forEach(r=>statuses.set(r.status,(statuses.get(r.status)??0)+1));
 const blocks=new Map<string,number>([["Lunch",0],["Dinner",0],["Other",0]]);
 res.forEach(r=>{const raw=String(r.time_block??"").toLowerCase();const block=raw.includes("lunch")?"Lunch":raw.includes("dinner")?"Dinner":(r.reservation_time<"17:00:00"?"Lunch":r.reservation_time<="23:00:00"?"Dinner":"Other");blocks.set(block,(blocks.get(block)??0)+1);});
 const monthNames=["January","February","March","April","May","June","July","August","September","October","November","December"];const months=new Map<number,number>(monthNames.map((_,index)=>[index+1,0]));
 monthlyPayments.forEach(p=>{if(p.paid_at){const month=Number(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Manila",month:"numeric"}).format(new Date(p.paid_at)));if(month>=1&&month<=12)months.set(month,(months.get(month)??0)+Number(p.amount||0));}});
 const regStatuses=new Map<string,number>([["upcoming",0],["done",0],["cancelled",0]]);regs.forEach(r=>regStatuses.set(r.status,(regStatuses.get(r.status)??0)+1));
 const totalStatus=[...statuses.values()].reduce((sum,value)=>sum+value,0);const dominantStatus=[...statuses.entries()].sort((a,b)=>b[1]-a[1])[0];
 const statusSummary=$("#reservationStatusSummary");if(statusSummary)statusSummary.textContent=totalStatus&&dominantStatus?`${totalStatus} reservations · Most common: ${reportLabel(dominantStatus[0])} (${dominantStatus[1]})`:"No reservations in this date range";
 const blockTotal=[...blocks.values()].reduce((sum,value)=>sum+value,0);const blockSummary=$("#reservationBlockSummary");if(blockSummary)blockSummary.textContent=blockTotal?`${blockTotal} reservations · Lunch ${blocks.get("Lunch")??0} · Dinner ${blocks.get("Dinner")??0}`:"No reservations in this date range";
 const currentYearTotal=[...months.values()].reduce((sum,value)=>sum+value,0);const monthlySummary=$("#monthlyRevenueSummary");if(monthlySummary)monthlySummary.textContent=`${money(currentYearTotal)} collected this year · Paid payments`;
 const totalRegistrations=[...regStatuses.values()].reduce((sum,value)=>sum+value,0);const dominantRegistration=[...regStatuses.entries()].sort((a,b)=>b[1]-a[1])[0];const registrationSummary=$("#registrationStatusSummary");if(registrationSummary)registrationSummary.textContent=totalRegistrations&&dominantRegistration?`${totalRegistrations} registrations · Most common: ${reportLabel(dominantRegistration[0])} (${dominantRegistration[1]})`:"No event registrations in this date range";
 chartInstances.forEach(c=>c?.destroy?.());chartInstances=[];
 if(typeof Chart!=="undefined"){
  const gridColor="rgba(120,101,88,.13)";const common={responsive:true,maintainAspectRatio:false,plugins:{tooltip:{enabled:true},legend:{position:"bottom",labels:{usePointStyle:true,boxWidth:8,boxHeight:8,padding:12}}}};
  chartInstances.push(new Chart($("#reservationStatusChart"),{type:"doughnut",data:{labels:[...statuses.keys()].map(reportLabel),datasets:[{label:"Reservations",data:[...statuses.values()],backgroundColor:["#7A1C1C","#2E7D50","#C58A2B","#B94A48","#8B817A"],borderColor:"#fffdfa",borderWidth:2}]},options:{...common,cutout:"64%"}}));
  chartInstances.push(new Chart($("#reservationBlockChart"),{type:"bar",data:{labels:[...blocks.keys()],datasets:[{label:"Reservations",data:[...blocks.values()],backgroundColor:["#7A1C1C","#C5A059","#8B817A"],borderRadius:7}]},options:{...common,plugins:{...common.plugins,legend:{display:false}},scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:gridColor},ticks:{precision:0}}}}}));
  chartInstances.push(new Chart($("#monthlySalesChart"),{type:"line",data:{labels:monthNames.map(month=>month.slice(0,3)),datasets:[{label:"Payments collected (₱)",data:monthNames.map((_,index)=>months.get(index+1)??0),tension:.32,fill:true,borderColor:"#C5A059",backgroundColor:"rgba(197,160,89,.15)",pointRadius:2.5}]},options:{...common,plugins:{...common.plugins,legend:{display:false}},scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:gridColor},ticks:{callback:(value:any)=>`₱${Number(value).toLocaleString("en-PH")}`}}}}}));
  chartInstances.push(new Chart($("#registrationStatusChart"),{type:"bar",data:{labels:[...regStatuses.keys()].map(reportLabel),datasets:[{label:"Registrations",data:[...regStatuses.values()],backgroundColor:"#7A1C1C",borderRadius:7}]},options:{...common,plugins:{...common.plugins,legend:{display:false}},scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:gridColor},ticks:{precision:0}}}}}));
 }
 const tableReservations=tableFilteredReservations(res);$("#reservationTableCount")!.textContent=`${tableReservations.length} records`;const rr=$("#reservationRows")!;
 rr.innerHTML=tableReservations.slice(0,100).map(r=>`<tr><td>#${r.reservation_id}${r.confirmation_code?`<br><small>${esc(r.confirmation_code)}</small>`:""}</td><td>${esc(r.reservation_date)}<br><span class="text-secondary">${esc(r.reservation_time)}</span></td><td>${esc(customerNames.get(r.customer_id)??`Customer #${r.customer_id}`)}</td><td>${r.guest_count}</td><td>${esc(r.time_block??(r.reservation_time<"17:00:00"?"lunch":"dinner"))}${r.seating_area?` · ${esc(r.seating_area==="alfresco"?"Alfresco":"Dine-in")}`:""}</td><td><span class="badge text-bg-light">${esc(r.status)}</span></td></tr>`).join("")||'<tr><td colspan="6" class="empty-state">No reservations match these filters.</td></tr>';
 const filteredPaymentRows=tableFilteredPayments(payments);const paymentRows=$("#paymentRows")!;$("#paymentTableCount")!.textContent=`${filteredPaymentRows.length} records`;
 paymentRows.innerHTML=filteredPaymentRows.slice(0,150).map(p=>`<tr><td>${esc(p.reference_number??("PAY-"+p.payment_id))}</td><td>${esc(p.payment_type.replaceAll("_"," "))}</td><td>${money(p.amount)}</td><td><span class="payment-status-badge status-${esc(p.status.toLowerCase())}">${esc(p.status)}</span></td><td>${esc(p.refund_status??"—")}</td><td>${p.refund_amount==null?"—":money(p.refund_amount)}</td><td>${p.refunded_at?new Date(p.refunded_at).toLocaleString():"—"}</td><td>${new Date(p.created_at).toLocaleString()}</td><td><button type="button" class="payment-view-button" data-view-payment="${p.payment_id}">View</button></td></tr>`).join("")||'<tr><td colspan="9" class="empty-state">No payment records match these filters.</td></tr>';
 const ar=$("#recentActivityRows")!;ar.innerHTML=activities.map(a=>`<tr><td>${new Date(a.created_at).toLocaleString()}</td><td>${esc(a.actor_employee_code??"System")}</td><td>${esc(a.actor_role??"—")}</td><td>${esc(a.module)}</td><td>${esc(a.action)}</td><td>${esc(a.description)}</td></tr>`).join("")||'<tr><td colspan="6" class="empty-state">No activity recorded yet.</td></tr>';
}

["paymentTableSearch","paymentStatusFilter","paymentMethodFilter","paymentDateFrom","paymentDateTo","reservationTableSearch","reservationStatusTableFilter","reservationDateFrom","reservationDateTo"].forEach(id=>{const control=document.getElementById(id);control?.addEventListener(control instanceof HTMLInputElement&&control.type==="search"?"input":"change",render);});
$("#clearPaymentFilters")?.addEventListener("click",()=>{["paymentTableSearch","paymentStatusFilter","paymentMethodFilter","paymentDateFrom","paymentDateTo"].forEach(id=>{const control=document.getElementById(id) as HTMLInputElement|HTMLSelectElement|null;if(control)control.value=id.includes("Status")||id.includes("Method")?"all":"";});render();});
$("#clearReservationFilters")?.addEventListener("click",()=>{["reservationTableSearch","reservationStatusTableFilter","reservationDateFrom","reservationDateTo"].forEach(id=>{const control=document.getElementById(id) as HTMLInputElement|HTMLSelectElement|null;if(control)control.value=id.includes("Status")?"all":"";});render();});
$("#downloadPaymentCsv")?.addEventListener("click",()=>{void downloadPaymentHistoryExcel();});
$("#paymentRows")?.addEventListener("click",(event)=>{const button=(event.target as HTMLElement).closest<HTMLButtonElement>("[data-view-payment]");if(!button)return;const paymentId=Number(button.dataset.viewPayment);if(!Number.isSafeInteger(paymentId)||paymentId<=0)return;void openPaymentDetails(paymentId).catch(error=>{const message=$("#paymentDetailsMessage");const content=$("#paymentDetailsContent");if(message){message.hidden=false;message.textContent=error instanceof Error?error.message:"Unable to load payment details.";}if(content)content.hidden=true;});});
$("#closePaymentDetails")?.addEventListener("click",closePaymentDetails);
$("#paymentDetailsModal")?.addEventListener("click",(event)=>{if(event.target===$("#paymentDetailsModal"))closePaymentDetails();});
document.addEventListener("keydown",(event)=>{if(event.key==="Escape")closePaymentDetails();});
$("#periodPreset")?.addEventListener("change",()=>{presetDates();if(($("#periodPreset") as HTMLSelectElement).value!=="custom")void loadData().catch(e=>{clearReportSkeletons();setMessage(e instanceof Error?e.message:"Could not load report data.");});});$("#applyButton")?.addEventListener("click",()=>{const {from,to}=getRange();if(($("#periodPreset") as HTMLSelectElement).value!=="all"&&(!from||!to||from>to)){setMessage("Choose a valid date range.");return;}void loadData().catch(e=>{clearReportSkeletons();setMessage(e instanceof Error?e.message:"Could not load report data.");});});$("#logoutButton")?.addEventListener("click",async()=>{try{await logoutAdmin();}catch(e){setMessage(e instanceof Error?e.message:"Unable to sign out.");}});
presetDates();(async()=>{try{if(await verifyAdmin())await loadData();}catch(e){clearReportSkeletons();setMessage(e instanceof Error?e.message:"Could not load report data.");}})();

// FORKFUL: Refresh paid income and mock-refund totals when an admin returns to this tab.
window.addEventListener("focus",async()=>{try{if(await verifyAdmin())await loadData();}catch(e){clearReportSkeletons();setMessage(e instanceof Error?e.message:"Could not refresh report data.");}});