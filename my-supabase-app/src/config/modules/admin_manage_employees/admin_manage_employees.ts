import { showTableSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { logoutAdmin, protectAdminBackForwardCache } from "../shared/adminSession.ts";
import { showResultModal, setButtonLoading, confirmModal } from "../shared/forkfulUI.ts";
import { matchesTextAndDateSearch } from "../shared/dateSearch.ts";

protectAdminBackForwardCache();

type Employee = { employee_id:number; employee_code:string; first_name:string; last_name:string; email:string|null; phone:string|null; is_active:boolean; created_at:string; auth_user_id:string|null };
const $ = <T extends HTMLElement>(selector:string) => document.querySelector<T>(selector);
const rows = $("#employeeRows") as HTMLTableSectionElement;
const searchInput = $("#searchInput") as HTMLInputElement;
const statusFilter = $("#statusFilter") as HTMLSelectElement;
const roleFilter = $("#roleFilter") as HTMLSelectElement;
const pageMessage = $("#pageMessage") as HTMLElement;
let employees: Employee[] = [];
let roles = new Map<number,string>();
let currentRole = "";

function setMessage(text:string, ok=false){
  if (pageMessage) pageMessage.textContent = "";
  showResultModal(text, ok ? "success" : "error", ok ? "Success" : "Unable to complete action");
}
async function callAdminFunction(body:Record<string,unknown>){
  const {data,error}=await supabase.functions.invoke("employee-admin",{body});
  if(error) throw new Error(error.message);
  if(data?.error) throw new Error(data.error);
  return data;
}
async function checkRole(){
  const {data:userData,error:userError}=await supabase.auth.getUser();
  if(userError||!userData.user){location.href="../staff_login/staff_login.html";return false;}
  // current_employee_role() performs employee-active and role validation in one DB request.
  const {data:role,error:roleError}=await supabase.rpc("current_employee_role");
  if(roleError||!role){try{await supabase.functions.invoke("employee-admin",{body:{action:"log_auth_event",auth_action:"logout"}});}catch{} await supabase.auth.signOut();location.href="../staff_login/staff_login.html";return false;}
  currentRole=String(role);
  $("#currentRole")!.textContent=currentRole;
  if(!["Superadmin","Admin"].includes(currentRole)){location.href="../staff_dashboard/staff_dashboard.html";return false;}
  if(currentRole!=="Superadmin") $("#newRole")!.querySelector('option[value="Admin"]')?.remove();
  return true;
}
async function loadEmployees(){
  showTableSkeleton(rows, 7, 5);
  try {
  const [employeeResult,staffResult]=await Promise.all([
    supabase.from("employeedb").select("employee_id,employee_code,first_name,last_name,email,phone,is_active,created_at,auth_user_id").order("created_at",{ascending:false}),
    // PostgREST follows staffdb.role_id -> roledb.role_id, replacing two list queries with one.
    supabase.from("staffdb").select("employee_id,roledb(role_name)"),
  ]);
  if(employeeResult.error) { finishSkeleton(rows); throw new Error(employeeResult.error.message); }
  if(staffResult.error) { finishSkeleton(rows); throw new Error(staffResult.error.message); }
  finishSkeleton(rows);
  employees=(employeeResult.data??[]) as Employee[];
  roles=new Map<number,string>((staffResult.data??[]).map((r: any)=>[r.employee_id,r.roledb?.role_name??"Unassigned"]));
  renderEmployees();
  } catch (error) {
    finishSkeleton(rows);
    setLoadedText($("#employeeCount"), "Employee records unavailable");
    rows.innerHTML = '<tr><td colspan="7" class="empty-state">Employee records could not be loaded.</td></tr>';
    throw error;
  }
}
function renderEmployees(){
  const query=searchInput.value.trim().toLowerCase();
  const filtered=employees.filter(e=>{
    const role=roles.get(e.employee_id)??"Unassigned";
    const matchesSearch=matchesTextAndDateSearch(query,[e.employee_code,e.first_name,e.last_name,e.email,e.phone,role],[e.created_at]);
    return matchesSearch&&(statusFilter.value==="all"||(statusFilter.value==="active"?e.is_active:!e.is_active))&&(roleFilter.value==="all"||role===roleFilter.value);
  });
  setLoadedText($("#employeeCount"), `Showing ${filtered.length} of ${employees.length} employees`);
  if(!filtered.length){rows.innerHTML='<tr><td colspan="7" class="empty-state">No matching employees found.</td></tr>';return;}
  rows.innerHTML=filtered.map(e=>{
    const role=roles.get(e.employee_id)??"Unassigned";
    const status=e.is_active?'<span class="badge rounded-pill status-active">Active</span>':'<span class="badge rounded-pill status-inactive">Inactive</span>';
    return `<tr><td><strong>${escapeHtml(e.employee_code)}</strong></td><td>${escapeHtml(e.first_name)} ${escapeHtml(e.last_name)}</td><td>${escapeHtml(e.email??"—")}<br><span class="text-secondary">${escapeHtml(e.phone??"")}</span></td><td><span class="badge badge-role">${escapeHtml(role)}</span></td><td>${status}</td><td>${new Date(e.created_at).toLocaleDateString()}</td><td><div class="action-buttons"><button class="btn btn-outline-secondary" data-action="edit" data-id="${e.employee_id}">Edit</button>${currentRole==="Superadmin"?`<button class="btn btn-outline-secondary" data-action="role" data-id="${e.employee_id}">Role</button>`:""}<button class="btn btn-outline-secondary" data-action="reset" data-id="${e.employee_id}">Reset password</button><button class="btn ${e.is_active?"btn-outline-danger":"btn-outline-success"}" data-action="active" data-id="${e.employee_id}" data-active="${e.is_active}">${e.is_active?"Deactivate":"Reactivate"}</button></div></td></tr>`;
  }).join("");
}
function escapeHtml(value:string){return value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));}
function openModal(id:string){ const modal=$<HTMLElement>(`#${id}`); if(modal) modal.hidden=false; }
function closeModal(id:string){ const modal=$<HTMLElement>(`#${id}`); if(modal) modal.hidden=true; }
document.querySelectorAll<HTMLElement>("[data-close-modal]").forEach(button=>button.addEventListener("click",()=>closeModal(button.dataset.closeModal!)));
document.querySelectorAll<HTMLElement>(".forkful-modal-overlay").forEach(modal=>modal.addEventListener("click",event=>{if(event.target===modal)modal.hidden=true;}));
document.addEventListener("keydown",event=>{if(event.key==="Escape")document.querySelectorAll<HTMLElement>(".forkful-modal-overlay:not([hidden])").forEach(modal=>modal.hidden=true);});
function setField(id:string,value:string){const field=$<HTMLInputElement|HTMLSelectElement>(`#${id}`);if(field)field.value=value;}

const EMPLOYEE_NAME_PATTERN = /^[\p{L} '-]+$/u;
const EMPLOYEE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMPLOYEE_NAME_INVALID = /[^\p{L} '-]/gu;

function setEmployeeFieldError(form:HTMLFormElement, fieldName:string, message:string){
  const input=form.elements.namedItem(fieldName) as HTMLInputElement | null;
  const error=form.querySelector<HTMLElement>(`[data-error-for="${fieldName}"]`);
  if(error){error.textContent=message;error.hidden=!message;}
  input?.classList.toggle("is-invalid",Boolean(message));
  input?.setAttribute("aria-invalid",message?"true":"false");
}
function clearEmployeeFormErrors(form:HTMLFormElement){
  ["first_name","last_name","email","phone","password"].forEach(name=>setEmployeeFieldError(form,name,""));
}
function validateEmployeeForm(form:HTMLFormElement, requirePassword=false):boolean{
  const value=(name:string)=>String(new FormData(form).get(name)??"").trim();
  const firstName=value("first_name");
  const lastName=value("last_name");
  const email=value("email");
  const phone=value("phone");
  const password=String(new FormData(form).get("password")??"");
  const firstNameError=!firstName||!EMPLOYEE_NAME_PATTERN.test(firstName)
    ? "Use letters only; spaces, hyphens, and apostrophes are allowed." : "";
  const lastNameError=!lastName||!EMPLOYEE_NAME_PATTERN.test(lastName)
    ? "Use letters only; spaces, hyphens, and apostrophes are allowed." : "";
  const emailError=email&&!EMPLOYEE_EMAIL_PATTERN.test(email) ? "Enter a valid email address." : "";
  const phoneError=phone&&!/^09\d{9}$/.test(phone) ? "Enter 11 digits starting with 09." : "";
  const passwordError=requirePassword&&password.length<8 ? "Temporary password must be at least 8 characters." : "";
  setEmployeeFieldError(form,"first_name",firstNameError);
  setEmployeeFieldError(form,"last_name",lastNameError);
  setEmployeeFieldError(form,"email",emailError);
  setEmployeeFieldError(form,"phone",phoneError);
  if(requirePassword)setEmployeeFieldError(form,"password",passwordError);
  if(firstNameError||lastNameError||emailError||phoneError||passwordError){
    const firstInvalid=form.querySelector<HTMLInputElement>(".is-invalid");
    firstInvalid?.focus();
    return false;
  }
  return true;
}
function refreshEmployeeSubmitState(form:HTMLFormElement){
  const value=(name:string)=>String(new FormData(form).get(name)??"").trim();
  const firstName=value("first_name");
  const lastName=value("last_name");
  const email=value("email");
  const phone=value("phone");
  const password=String(new FormData(form).get("password")??"");
  const requirePassword=form.id==="createEmployeeForm" || form.id==="employeeResetForm";
  const valid=Boolean(firstName && EMPLOYEE_NAME_PATTERN.test(firstName) && lastName && EMPLOYEE_NAME_PATTERN.test(lastName))
    && (!email || EMPLOYEE_EMAIL_PATTERN.test(email))
    && (!phone || /^09\d{9}$/.test(phone))
    && (!requirePassword || password.length>=8)
    && form.checkValidity();
  const button=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(button && button.dataset.forkfulLoading!=="true") button.disabled=!valid;
}
function bindEmployeeFormInputs(form:HTMLFormElement){
  const refresh=()=>refreshEmployeeSubmitState(form);
  form.addEventListener("input",refresh);
  form.addEventListener("change",refresh);
  form.addEventListener("reset",()=>window.setTimeout(refresh,0));
  form.querySelectorAll<HTMLInputElement>('input[name="first_name"], input[name="last_name"]').forEach(input=>{
    input.addEventListener("beforeinput",event=>{
      const inputEvent=event as InputEvent;
      if(inputEvent.data&&/[^\p{L} '-]/u.test(inputEvent.data))event.preventDefault();
    });
    input.addEventListener("input",()=>{
      input.value=input.value.replace(EMPLOYEE_NAME_INVALID,"");
      EMPLOYEE_NAME_INVALID.lastIndex=0;
      setEmployeeFieldError(form,input.name,"");
    });
  });
  const phone=form.querySelector<HTMLInputElement>('input[name="phone"]');
  phone?.addEventListener("input",()=>{
    phone.value=phone.value.replace(/\D/g,"").slice(0,11);
    setEmployeeFieldError(form,"phone","");
  });
  ["email","password"].forEach(name=>form.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.addEventListener("input",()=>setEmployeeFieldError(form,name,"")));
  refresh();
}
function showCreateEmployeeResult(title:string,message:string){
  const failed=/failed|could not|unable/i.test(title);
  showResultModal(message, failed ? "error" : "success", title);
}

const createEmployeeForm=$("#createEmployeeForm") as HTMLFormElement | null;
const employeeEditForm=$("#employeeEditForm") as HTMLFormElement | null;
if(createEmployeeForm)bindEmployeeFormInputs(createEmployeeForm);
if(employeeEditForm)bindEmployeeFormInputs(employeeEditForm);
function bindRequiredEmployeeForm(form:HTMLFormElement){
  const refresh=()=>{
    const employeeId=String(new FormData(form).get("employee_id")??"").trim();
    const button=form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const valid=form.checkValidity() && Boolean(employeeId);
    if(button && button.dataset.forkfulLoading!=="true") button.disabled=!valid;
  };
  form.addEventListener("input",refresh);
  form.addEventListener("change",refresh);
  form.addEventListener("reset",()=>window.setTimeout(refresh,0));
  refresh();
}
const employeeRoleForm=$("#employeeRoleForm") as HTMLFormElement|null;
const employeeResetForm=$("#employeeResetForm") as HTMLFormElement|null;
if(employeeRoleForm)bindRequiredEmployeeForm(employeeRoleForm);
if(employeeResetForm)bindRequiredEmployeeForm(employeeResetForm);
$("#openCreateEmployeeModal")?.addEventListener("click",()=>{openModal("createEmployeeModal");refreshEmployeeSubmitState(createEmployeeForm!);});

createEmployeeForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.currentTarget as HTMLFormElement;
  if(!validateEmployeeForm(form,true))return;
  const data=new FormData(form);
  const payload={action:"create_employee",first_name:String(data.get("first_name")??""),last_name:String(data.get("last_name")??""),email:String(data.get("email")??""),phone:String(data.get("phone")??""),password:String(data.get("password")??""),role_name:String(data.get("role_name")??"Staff")};
  const submitButton=$("#createEmployeeSubmit") as HTMLButtonElement | null;
  if(submitButton) setButtonLoading(submitButton,true,"Creating employee…");
  try{
    const result=await callAdminFunction(payload);
    const employeeCode=String(result.data?.employee_code??"");
    closeModal("createEmployeeModal");
    form.reset();
    clearEmployeeFormErrors(form);
    showCreateEmployeeResult("Employee created successfully",employeeCode
      ? `Employee ID: ${employeeCode}. Share the temporary password securely.`
      : "The employee account has been created successfully.");
    try{await loadEmployees();}
    catch(error){setMessage(error instanceof Error?error.message:"Employee was created, but the list could not be refreshed.");}
  }catch(error){
    showCreateEmployeeResult("Employee creation failed",error instanceof Error?error.message:"Could not create employee.");
  }finally{
    if(submitButton) setButtonLoading(submitButton,false);
    refreshEmployeeSubmitState(form);
  }
});
rows.addEventListener("click",async event=>{
  const button=(event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");if(!button)return;
  const employeeId=Number(button.dataset.id);const employee=employees.find(e=>e.employee_id===employeeId);if(!employee)return;
  const action=button.dataset.action;
  if(action==="edit"){
    setField("editEmployeeId",String(employeeId));setField("editFirstName",employee.first_name);setField("editLastName",employee.last_name);setField("editEmail",employee.email??"");setField("editPhone",employee.phone??"");openModal("employeeEditModal");if(employeeEditForm)refreshEmployeeSubmitState(employeeEditForm);return;
  }
  if(action==="role"){
    setField("roleEmployeeId",String(employeeId));setField("editEmployeeRole",roles.get(employeeId)??"Staff");openModal("employeeRoleModal");employeeRoleForm?.dispatchEvent(new Event("input",{bubbles:true}));return;
  }
  if(action==="reset"){
    setField("resetEmployeeId",String(employeeId));setField("resetEmployeePassword","");$("#resetEmployeeMessage")!.textContent=`Set a new temporary password for ${employee.employee_code}.`;openModal("employeeResetModal");employeeResetForm?.dispatchEvent(new Event("input",{bubbles:true}));return;
  }
  if(action==="active"){
    const is_active=button.dataset.active!=="true";
    if(!is_active){
      const confirmed=await confirmModal({title:"Deactivate account?",message:`Deactivate ${employee.employee_code}? This employee will no longer be able to sign in.`,confirmText:"Deactivate",danger:true});
      if(!confirmed)return;
    }
    setButtonLoading(button,true,is_active?"Reactivating…":"Deactivating…");
    try{await callAdminFunction({action:"set_active",employee_id:employeeId,is_active});setMessage(is_active?"Employee account reactivated.":"Employee account deactivated.",true);await loadEmployees();}
    catch(error){setMessage(error instanceof Error?error.message:"Could not update employee status.");}
    finally{setButtonLoading(button,false);}
  }
});

employeeEditForm?.addEventListener("submit",async event=>{
  event.preventDefault();const form=event.currentTarget as HTMLFormElement;
  if(!validateEmployeeForm(form))return;
  const data=new FormData(form);
  const submitButton=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(submitButton) setButtonLoading(submitButton,true,"Saving changes…");
  try{await callAdminFunction({action:"edit_employee",employee_id:Number(data.get("employee_id")),first_name:String(data.get("first_name")??""),last_name:String(data.get("last_name")??""),email:String(data.get("email")??""),phone:String(data.get("phone")??"")});closeModal("employeeEditModal");clearEmployeeFormErrors(form);setMessage("Employee details updated.",true);await loadEmployees();}
  catch(error){setMessage(error instanceof Error?error.message:"Could not update employee details.");}
  finally{if(submitButton)setButtonLoading(submitButton,false);refreshEmployeeSubmitState(form);}
});

$("#employeeRoleForm")?.addEventListener("submit",async event=>{
  event.preventDefault();const form=event.currentTarget as HTMLFormElement;const data=new FormData(form);
  const submitButton=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(!form.checkValidity()) { form.reportValidity(); return; }
  if(submitButton) setButtonLoading(submitButton,true,"Saving role…");
  try{await callAdminFunction({action:"set_role",employee_id:Number(data.get("employee_id")),role_name:String(data.get("role_name"))});closeModal("employeeRoleModal");setMessage("Employee role updated.",true);await loadEmployees();}
  catch(error){setMessage(error instanceof Error?error.message:"Could not update employee role.");}
  finally{if(submitButton)setButtonLoading(submitButton,false);}
});

$("#employeeResetForm")?.addEventListener("submit",async event=>{
  event.preventDefault();const form=event.currentTarget as HTMLFormElement;const data=new FormData(form);const employeeId=Number(data.get("employee_id"));
  const submitButton=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(!form.checkValidity()) { form.reportValidity(); return; }
  if(submitButton) setButtonLoading(submitButton,true,"Resetting password…");
  try{await callAdminFunction({action:"reset_password",employee_id:employeeId,password:String(data.get("password")??"")});closeModal("employeeResetModal");form.reset();setMessage("Employee password reset. Share the temporary password securely.",true);}
  catch(error){setMessage(error instanceof Error?error.message:"Could not reset employee password.");}
  finally{if(submitButton)setButtonLoading(submitButton,false);}
});
searchInput.addEventListener("input",renderEmployees);statusFilter.addEventListener("change",renderEmployees);roleFilter.addEventListener("change",renderEmployees);
$("#refreshButton")?.addEventListener("click",async event=>{
  const button=event.currentTarget as HTMLButtonElement;
  setButtonLoading(button,true,"Refreshing…");
  try{await loadEmployees();}
  catch(error){setMessage(error instanceof Error?error.message:"Could not refresh employees.");}
  finally{setButtonLoading(button,false);}
});
$("#logoutButton")?.addEventListener("click",async event=>{
  const button=event.currentTarget as HTMLButtonElement;
  setButtonLoading(button,true,"Signing out…");
  try{await logoutAdmin();}
  catch(error){setMessage(error instanceof Error?error.message:"Unable to sign out.");setButtonLoading(button,false);}
});
(async()=>{try{if(await checkRole())await loadEmployees();}catch(error){setMessage(error instanceof Error?error.message:"Could not load employees.");}})();
