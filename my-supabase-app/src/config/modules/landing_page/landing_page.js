import { supabase } from "../../../supabase.ts";
(function () {
  "use strict";
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const header = $(".site-header"), nav = $("#siteNav"), toggle = $("#navToggle");
  function onScroll(){ header?.classList.toggle("is-scrolled", window.scrollY > 40); }
  window.addEventListener("scroll", onScroll, {passive:true}); onScroll();
  function setMenu(open){ nav?.classList.toggle("is-open",open); toggle?.setAttribute("aria-expanded",String(open)); }
  toggle?.addEventListener("click",()=>setMenu(toggle.getAttribute("aria-expanded")!=="true"));
  document.addEventListener("keydown",e=>{if(e.key==="Escape")setMenu(false);});
  $$("a",nav).forEach(a=>a.addEventListener("click",()=>setMenu(false)));
  const navLinks=$$(".site-nav a[href^='#']"), watched=navLinks.map(a=>$(a.getAttribute("href"))).filter(Boolean);
  if("IntersectionObserver" in window){const spy=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting)navLinks.forEach(a=>a.classList.toggle("is-current",a.getAttribute("href")==="#"+entry.target.id));}),{rootMargin:"-45% 0px -50% 0px"});watched.forEach(section=>spy.observe(section));}
  const slides=$$(".hero-slide"); let slideIndex=0;
  if(slides.length>1&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches)setInterval(()=>{slides[slideIndex].classList.remove("is-active");slideIndex=(slideIndex+1)%slides.length;slides[slideIndex].classList.add("is-active");},5500);
  const revealEls=$$(".reveal");
  if("IntersectionObserver" in window){const io=new IntersectionObserver((entries,obs)=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-visible");obs.unobserve(entry.target);}}),{threshold:.15});revealEls.forEach(el=>io.observe(el));}else revealEls.forEach(el=>el.classList.add("is-visible"));
  $$("#reviewsTrack").forEach(track=>{const scroll=dir=>{const card=$(".review-card",track);track.scrollBy({left:dir*(card?card.getBoundingClientRect().width+16:260),behavior:"smooth"});};$("#revPrev")?.addEventListener("click",()=>scroll(-1));$("#revNext")?.addEventListener("click",()=>scroll(1));track.tabIndex=0;});
  const reviewQrDialog = $("#reviewQrDialog");
  $("#openReviewQrBtn")?.addEventListener("click", () => {
    if (reviewQrDialog && !reviewQrDialog.open) reviewQrDialog.showModal();
  });
  $("#closeReviewQrBtn")?.addEventListener("click", () => reviewQrDialog?.close());
  reviewQrDialog?.addEventListener("click", event => {
    if (event.target === reviewQrDialog && reviewQrDialog.open) reviewQrDialog.close();
  });
  const reviewQrImage = $("#reviewQrImage");
  const reviewQrPlaceholder = $("#reviewQrPlaceholder");
  const showReviewQrPlaceholder = () => {
    if (reviewQrImage) reviewQrImage.hidden = true;
    if (reviewQrPlaceholder) reviewQrPlaceholder.hidden = false;
  };
  reviewQrImage?.addEventListener("error", showReviewQrPlaceholder);
  if (reviewQrImage?.complete && !reviewQrImage.naturalWidth) showReviewQrPlaceholder();

  const info=$("#infoDialog");
  function showInfo(title,message){$("#infoTitle").textContent=title;$("#infoBody").replaceChildren(Object.assign(document.createElement("p"),{textContent:message}));info?.showModal();}
  $("#infoClose")?.addEventListener("click",()=>info.close());
  info?.addEventListener("click",e=>{if(e.target===info)info.close();});
  $$("[data-legal]").forEach(a=>a.addEventListener("click",e=>{e.preventDefault();showInfo(a.dataset.legal,"This information will be published here.");}));
  $("#year").textContent=String(new Date().getFullYear());

  const money=value=>"₱"+Number(value||0).toLocaleString("en-PH",{minimumFractionDigits:2,maximumFractionDigits:2});
  const safe=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function watchDatabaseImages(root){
    $$(".is-loading img",root).forEach(image=>{
      const wrapper=image.parentElement;
      const finish=()=>wrapper?.classList.remove("is-loading");
      image.addEventListener("load",finish,{once:true});
      image.addEventListener("error",finish,{once:true});
      if(image.complete)finish();
    });
  }
  async function loadReviews(){
    const track = $("#reviewsTrack");
    if (!track) return;

    const { data, error } = await supabase
      .from("landing_reviews")
      .select("reviewer_name,rating,comment,display_order,created_at")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      console.error("Could not load landing-page reviews:", error);
      track.removeAttribute("aria-busy");
      track.innerHTML = '<li class="review-card">Reviews are temporarily unavailable.</li>';
      return;
    }
    if (!data?.length) {
      track.removeAttribute("aria-busy");
      track.innerHTML = '<li class="review-card">No guest reviews yet.</li>';
      return;
    }

    track.removeAttribute("aria-busy");
    track.innerHTML = data.map(review => {
      const rating = Math.max(1, Math.min(5, Number(review.rating) || 1));
      const stars = "★".repeat(rating) + "☆".repeat(5 - rating);
      return `<li class="review-card">
        <img src="/forkful-avatar.svg" alt="Guest reviewer" loading="lazy" onerror="this.onerror=null; this.src='/forkful-avatar.svg';">
        <div class="stars" role="img" aria-label="${rating} out of 5 stars">${stars}</div>
        <p>${safe(review.comment)}</p>
        <span class="reviewer">${safe(review.reviewer_name)}</span>
      </li>`;
    }).join("");
  }
  function updateHeroBusy(){
    const hero=$("#hero");
    if(hero&&!hero.classList.contains("is-content-loading")&&!hero.classList.contains("is-media-loading"))hero.removeAttribute("aria-busy");
  }
  function setAboutCardImage(id,url){
    const image=$("#"+id);if(!image)return;
    const wrapper=image.closest(".photo-card-img");
    const fallback=image.dataset.fallbackSrc||image.src;
    const finish=()=>wrapper?.classList.remove("is-loading");
    image.onload=finish;
    image.onerror=()=>{image.onload=finish;image.onerror=finish;image.src=fallback;};
    if(url)image.src=url;
    else if(image.complete){if(image.naturalWidth)finish();else image.src=fallback;}
  }
  async function loadLandingText(){
    const hero=$("#hero"),about=$("#about");
    try{
      const {data,error}=await supabase.from("hero_media")
        .select("content_data").eq("content_id",1).maybeSingle();
      if(error)throw error;
      if(!data?.content_data){
        setAboutCardImage("landingAboutCard1Image",null);
        setAboutCardImage("landingAboutCard2Image",null);
        return;
      }
      const content=data.content_data;
      const setText=(id,value)=>{const node=$("#"+id);if(node&&value!==null&&value!==undefined)node.textContent=value;};
      const setCard=(id,value)=>{const node=$("#"+id);if(!node||value===null||value===undefined)return;node.replaceChildren();String(value).split("\n").forEach((line,index)=>{if(index)node.append(document.createElement("br"));node.append(document.createTextNode(line));});};
      setText("landingHeroTitle",content.hero_title);
      setText("landingHeroScript",content.hero_script);
      setText("landingAboutHeading",content.about_heading);
      setText("landingAboutParagraph1",content.about_paragraph_1);
      setText("landingAboutParagraph2",content.about_paragraph_2);
      setCard("landingAboutCard1",content.about_card_1);
      setCard("landingAboutCard2",content.about_card_2);
      setAboutCardImage("landingAboutCard1Image",content.about_card_1_image);
      setAboutCardImage("landingAboutCard2Image",content.about_card_2_image);
    }catch(error){
      console.error("Could not load landing-page text:",error);
      setAboutCardImage("landingAboutCard1Image",null);
      setAboutCardImage("landingAboutCard2Image",null);
    }finally{
      hero?.classList.remove("is-content-loading");
      about?.classList.remove("is-content-loading");
      about?.removeAttribute("aria-busy");
      updateHeroBusy();
    }
  }
  async function loadHero(){
    const hero=$("#hero"),host=$("#heroDynamicMedia"),fallback=$("#heroFallbackSlides");
    try{
      const {data,error}=await supabase.from("hero_media").select("media_type,url").eq("is_active",true).order("updated_at",{ascending:false}).limit(1).maybeSingle();
      if(error)throw error;
      if(!data?.url||!host||!fallback)return;
      const isVideo=data.media_type==="video";
      const media=isVideo?document.createElement("video"):document.createElement("img");
      media.className="hero-active-media";
      if(isVideo){media.autoplay=true;media.muted=true;media.loop=true;media.playsInline=true;media.preload="auto";media.setAttribute("playsinline","");media.setAttribute("muted","");}
      else {media.alt="Forkful Pasta Bar featured food";media.loading="eager";}
      await new Promise(resolve=>{
        let settled=false;
        const finish=loaded=>{
          if(settled)return;
          settled=true;
          if(loaded)fallback.hidden=true;
          else{host.replaceChildren();fallback.hidden=false;}
          resolve();
        };
        media.addEventListener(isVideo?"loadeddata":"load",()=>finish(true),{once:true});
        media.addEventListener("error",()=>finish(false),{once:true});
        host.replaceChildren(media);
        media.src=data.url;
        if(!isVideo&&media.complete)finish(media.naturalWidth>0);
        if(isVideo&&media.readyState>=2)finish(true);
      });
    }catch(error){
      console.error("Could not load landing-page hero media:",error);
      host?.replaceChildren();
      if(fallback)fallback.hidden=false;
    }finally{
      hero?.classList.remove("is-media-loading");
      updateHeroBusy();
    }
  }
  async function loadMenu(){
    const grid = $("#landingMenuGrid");
    if (!grid) return;

    const { data, error } = await supabase
      .from("menu_items")
      .select("menu_item_id,name,description,price,image_url,category_id,is_available,sort_order,menu_categories(name)")
      .order("sort_order", { ascending: true });

    if (error) {
      grid.innerHTML = '<p class="menu-loading">Our menu is temporarily unavailable.</p>';
      grid.removeAttribute("aria-busy");
      console.error("Could not load landing menu:", error);
      return;
    }

    const rows = data || [];
    if (!rows.length) {
      grid.innerHTML = '<p class="menu-loading">Our menu is being prepared. Please check back soon.</p>';
      grid.removeAttribute("aria-busy");
      return;
    }

    // Landing page is a preview only: show the requested menu category order.
    const categoryLabel = (value) => ["Red Sauce", "White Sauce", "Oil-Based"].includes(value) ? "Main Course (Pasta)" : value;
    const categoryOrder = ["Appetizers", "Main Course (Pasta)", "Desserts", "Drinks"];
    const categoryRank = (value) => { const rank = categoryOrder.indexOf(categoryLabel(value)); return rank < 0 ? categoryOrder.length : rank; };
    const orderedRows = rows.slice().sort((a, b) => {
      const aName = Array.isArray(a.menu_categories) ? a.menu_categories[0]?.name : a.menu_categories?.name;
      const bName = Array.isArray(b.menu_categories) ? b.menu_categories[0]?.name : b.menu_categories?.name;
      return categoryRank(aName || "") - categoryRank(bName || "") || Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(a.name).localeCompare(String(b.name));
    });
    const previewCount = () => window.matchMedia("(min-width: 961px)").matches ? 4 : 3;

    function renderPreview() {
      const limit = Math.max(previewCount(), categoryOrder.length);
      const categoryOf = (item) => {
        const raw = Array.isArray(item.menu_categories)
          ? item.menu_categories[0]?.name
          : item.menu_categories?.name;
        return categoryLabel(raw || "");
      };
      const visible = categoryOrder
        .map(category => orderedRows.find(item => categoryOf(item) === category))
        .filter(Boolean)
        .slice(0, limit);
      for (const item of orderedRows) {
        if (visible.length >= limit) break;
        if (!visible.includes(item)) visible.push(item);
      }
      visible.sort((a, b) => categoryRank(categoryOf(a)) - categoryRank(categoryOf(b)) || Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(a.name).localeCompare(String(b.name)));
      grid.innerHTML = visible.map(item => {
        const rawCategory = Array.isArray(item.menu_categories)
          ? item.menu_categories[0]?.name
          : item.menu_categories?.name;
        const category = categoryLabel(rawCategory || "");
        return `<article class="menu-card${item.is_available ? "" : " is-unavailable"}">
          <div class="menu-img${item.image_url ? " is-loading" : ""}">
            ${item.image_url
              ? `<img src="${safe(item.image_url)}" alt="${safe(item.name)}" loading="lazy">`
              : '<div class="menu-placeholder">Forkful</div>'}
            ${item.is_available ? "" : '<span class="menu-unavailable-badge">Unavailable</span>'}
          </div>
          <div class="menu-card-content">
            ${category ? `<span class="menu-category">${safe(category)}</span>` : ""}
            <h3>${safe(item.name)}</h3>
            <p>${safe(item.description)}</p>
            <div class="menu-card-bottom">
              <strong>${money(item.price)}</strong>
              <span class="menu-availability">${item.is_available ? "Available" : "Not available"}</span>
            </div>
          </div>
        </article>`;
      }).join("");
      watchDatabaseImages(grid);
    }

    renderPreview();
    grid.removeAttribute("aria-busy");

    // Update the number of preview cards if the customer resizes the screen.
    let lastCount = previewCount();
    window.addEventListener("resize", () => {
      const nextCount = previewCount();
      if (nextCount !== lastCount) {
        lastCount = nextCount;
        renderPreview();
      }
    }, { passive: true });
  }
  async function loadEvents(){
    const grid=$("#landingEventsGrid");if(!grid)return;
    const today=new Date();const localToday=new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
    const {data,error}=await supabase.from("restauranteventsdb").select("event_id,title,description,event_date,start_time,end_time,status,image_url").gte("event_date",localToday).eq("status","upcoming").eq("is_archived",false).order("event_date",{ascending:true}).order("start_time",{ascending:true});
    if(error){grid.innerHTML='<p class="menu-loading">Upcoming events are temporarily unavailable.</p>';grid.removeAttribute("aria-busy");return;}
    if(!data?.length){grid.innerHTML='<p class="menu-loading">There are no upcoming events at the moment. Please check back soon.</p>';grid.removeAttribute("aria-busy");return;}
    grid.innerHTML=data.map(event=>`<article class="event-card reveal is-visible"><div class="event-img${event.image_url ? " is-loading" : ""}">${event.image_url?`<img src="${safe(event.image_url)}" alt="${safe(event.title)}" loading="lazy">`:'<div class="menu-placeholder">Forkful Events</div>'}</div><div class="event-card-content"><h3>${safe(event.title)}</h3><p>${safe(event.description||"Join us for a special Forkful experience.")}</p><span class="event-tag">${new Date(event.event_date+"T00:00:00").toLocaleDateString("en-PH",{month:"long",day:"numeric",year:"numeric"})} · ${safe(String(event.start_time).slice(0,5))}</span></div></article>`).join("");
    watchDatabaseImages(grid);
    grid.removeAttribute("aria-busy");
  }
  Promise.all([loadHero(),loadLandingText(),loadMenu(),loadEvents(),loadReviews()]).catch(error=>console.error("Forkful landing content:",error));
})();