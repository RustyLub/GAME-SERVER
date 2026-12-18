import { useEffect, useState, type CSSProperties } from 'react'
import { apiBase } from '../lib/api'
import { loadPublicSiteConfig, usePublicSiteConfig } from '../lib/publicSiteConfig'

type Section={id:string;type:'hero'|'text'|'cards'|'table'|'gallery'|'html';title:string;visible:boolean;design?:{background?:string;color?:string;borderRadius?:number;paddingTop?:number;paddingBottom?:number;maxWidth?:number;textAlign?:'left'|'center'|'right'};content:{text?:string;eyebrow?:string;buttonText?:string;buttonUrl?:string;image?:string;html?:string;items?:{title?:string;text?:string;image?:string;value?:string}[]}}
type CmsSettings={maintenanceMode?:boolean;maintenanceMessage?:string;seo?:{title?:string;description?:string;keywords?:string;ogTitle?:string;ogDescription?:string;ogImage?:string;favicon?:string}}
type CmsResult={page:{title:string;slug?:string;seo:{title:string;description:string;image:string};sections:Section[]};settings:CmsSettings}
type CmsPageRecord=CmsResult['page'] & {slug:string}
function SectionView({section}:{section:Section}){
 const c=section.content||{}
 const d=section.design||{}
 const designStyle:CSSProperties={backgroundColor:d.background||undefined,color:d.color||undefined,borderRadius:d.borderRadius?d.borderRadius+'px':undefined,paddingTop:d.paddingTop?d.paddingTop+'px':undefined,paddingBottom:d.paddingBottom?d.paddingBottom+'px':undefined,maxWidth:d.maxWidth?d.maxWidth+'px':undefined,textAlign:d.textAlign||undefined,marginLeft:'auto',marginRight:'auto'}
 if(section.type==='hero')return <section className="content-section page-section" style={designStyle}><div className="server-card" style={c.image?{backgroundImage:'linear-gradient(90deg,rgba(0,0,0,.78),rgba(0,0,0,.25)),url("'+c.image.replace(/["'()]/g,'')+'")',backgroundSize:'cover',backgroundPosition:'center'}:{}}><p className="eyebrow">{c.eyebrow}</p><h1>{section.title}</h1><p>{c.text}</p>{c.buttonText&&<a className="steam-button" href={c.buttonUrl||'#'}>{c.buttonText}</a>}</div></section>
 if(section.type==='text')return <section className="content-section page-section" style={designStyle}><div className="server-card"><h2>{section.title}</h2><p style={{whiteSpace:'pre-wrap'}}>{c.text}</p></div></section>
 if(section.type==='html')return <section className="content-section page-section" style={designStyle}><div className="server-card"><iframe title={section.title||'HTML section'} sandbox="" srcDoc={'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px system-ui;margin:16px;color:#222}img{max-width:100%}</style></head><body>'+(c.html||'')+'</body></html>'} style={{width:'100%',minHeight:220,border:0,background:'#fff'}}/></div></section>
 if(section.type==='cards'||section.type==='gallery')return <section className="content-section page-section" style={designStyle}><div className="section-heading"><h2>{section.title}</h2></div><div className="page-columns">{(c.items||[]).map((item,i)=><article className="server-card" key={i}>{item.image&&<img src={item.image} alt="" loading="lazy" style={{width:'100%',maxHeight:220,objectFit:'cover'}}/>}<h3>{item.title}</h3><p>{item.text}</p></article>)}</div></section>
 return <section className="content-section page-section" style={designStyle}><div className="server-card"><h2>{section.title}</h2><div style={{overflowX:'auto'}}><table className="data-table"><thead><tr><th>Позиция</th><th>Описание</th><th>Значение</th></tr></thead><tbody>{(c.items||[]).map((item,i)=><tr key={i}><td>{item.title}</td><td>{item.text}</td><td>{item.value}</td></tr>)}</tbody></table></div></div></section>
}
export function CmsPageFallback({path,existingPage,isEnglish}:{path:string;existingPage:React.ReactNode;isEnglish:boolean}){
 const publicConfig=usePublicSiteConfig()
 const [data,setData]=useState<CmsResult|null>(null)
 const [siteSettings,setSiteSettings]=useState<CmsSettings|null>(null)
 useEffect(()=>{
  let active=true
  const slug=path==='/'?'home':path.replace(/^\/en\/?/,'').replace(/^\//,'')
  setData(null)
  const pageRequest=slug&&!slug.includes('/')?fetch(apiBase+'/public/pages/'+encodeURIComponent(slug),{cache:'no-store'}).then(async response=>response.ok?await response.json() as Promise<CmsResult>:null).catch(()=>null):Promise.resolve(null)
  const siteRequest=publicConfig?Promise.resolve(publicConfig):loadPublicSiteConfig()
  Promise.all([pageRequest,siteRequest]).then(([page,site])=>{
   if(!active)return
   setSiteSettings(site?.settings||null)
   const cachedPage=(site?.pages as CmsPageRecord[]|undefined)?.find(item=>item.slug===(slug==="home"?"/":slug)) || null
   const activePage=page?.page || cachedPage
   if(activePage)setData({page:activePage,settings:{...page?.settings,seo:activePage.seo||site?.settings?.seo}})
   else if(site?.settings?.maintenanceMode)setData({page:{title:"",seo:{title:"",description:"",image:""},sections:[]},settings:site.settings || {}})
   else setData(null)
  })
  return()=>{active=false}
 },[path,publicConfig])
 useEffect(()=>{
  const seo=data?.page.seo
  const globalSeo=data?.settings.seo||siteSettings?.seo
  if(!data&&!globalSeo)return
  if(data)document.title=seo?.title||globalSeo?.title||data.page.title
  else if(globalSeo?.title&&document.title!==globalSeo.title&&!document.title.endsWith(' | '+globalSeo.title))document.title=(document.title?document.title+' | ':'')+globalSeo.title
  const description=document.querySelector('meta[name="description"]')
  if(description&&(seo?.description||globalSeo?.description))description.setAttribute('content',seo?.description||globalSeo?.description||'')
  const keywords=document.querySelector('meta[name="keywords"]')
  if(keywords&&globalSeo?.keywords)keywords.setAttribute('content',globalSeo.keywords)
  const ogTitle=document.querySelector('meta[property="og:title"]')
  if(ogTitle)ogTitle.setAttribute('content',globalSeo?.ogTitle||seo?.title||globalSeo?.title||data?.page.title||document.title)
  const ogDescription=document.querySelector('meta[property="og:description"]')
  if(ogDescription&&(globalSeo?.ogDescription||seo?.description))ogDescription.setAttribute('content',globalSeo?.ogDescription||seo?.description||'')
  const ogImage=document.querySelector('meta[property="og:image"]')
  if(ogImage&&(globalSeo?.ogImage||seo?.image))ogImage.setAttribute('content',globalSeo?.ogImage||seo?.image||'')
  const favicon=document.querySelector('link[rel="icon"]')
  if(favicon&&globalSeo?.favicon)favicon.setAttribute('href',globalSeo.favicon)
 },[data,siteSettings])
 if(data?.settings.maintenanceMode)return <main className="content-section page-section"><div className="server-card"><p className="eyebrow">RUSTY.LUB</p><h1>{isEnglish?'Maintenance':'Технические работы'}</h1><p>{data.settings.maintenanceMessage}</p></div></main>
 if(data)return <>{data.page.sections.filter(section=>section.visible&&section.id!=="activity-points").map(section=><SectionView key={section.id} section={section}/>)}</>
 return <>{existingPage}</>
}
