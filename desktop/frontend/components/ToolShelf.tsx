"use client";
import {createContext, useContext, useEffect, useState} from "react";
import {ArrowUpRight, Check, Download, Plus} from "lucide-react";
import {desktopApi} from "@/lib/bridge";
import {useLanguage} from "./LanguageProvider";
import {UiButton} from "./Controls";
import {ConfirmDialog} from "./ConfirmDialog";

export const previewTools = process.env.NODE_ENV === "development";
export type Components = {
  catalog: Record<string,Record<string,string[]>>;
  installed: string[];
  upgrade?: string[];
};
export function useToolStore(enabled:boolean) {
  const [state,set] = useState<Components>({catalog:{},installed:[]});
  const [busy,wait] = useState("loading");
  const [error,fail] = useState(false);
  useEffect(()=>{
    if(!enabled) return;
    let live=true;
    desktopApi.toolComponents().then(v=>{if(live)set(v)}).catch(()=>{if(live)fail(true)})
      .finally(()=>{if(live)wait("")});
    return ()=>{live=false};
  },[enabled]);
  async function install(id:string,done:()=>void) {
    if(busy)return;
    wait(id); fail(false);
    try {set(await desktopApi.toolComponents(id));done()}
    catch {fail(true)}
    finally {wait("")}
  }
  return {...state,ready:!!state.catalog.captions,busy,error,install};
}
export const Tools = createContext<ReturnType<typeof useToolStore>|null>(null);
export function useTools(){return useContext(Tools)!}
function useText(){
  const {language}=useLanguage();
  return (zh:string,en:string,ja:string)=>language==="zh"?zh:language==="ja"?ja:en;
}
function Failure(){
  const t=useText();
  return <p role="alert">{t("下载或校验失败。请检查网络与磁盘权限，然后重试。","Download or verification failed. Check your network and folder permissions, then retry.","取得または検証に失敗しました。接続と書き込み権限を確認し再試行してください。")}</p>
}
export function CatalogResource(){
  const store=useTools(),t=useText();
  if(!store)return null;
  return <section className="primary-panel tool-catalog">
    <div><h2>{t("工具相关资源","Tool catalog","ツール用リソース")}</h2>
    <p className="field-help">{t("仅下载工具说明、配置要求与教程。工具本身在「工具」页单独安装。","Only downloads descriptions, requirements and instructions. Install components separately in Tools.","説明・必要環境・使い方のみ取得します。各機能は「ツール」で個別に導入します。")}</p>
    {store.error&&<Failure/>}</div>
    <UiButton compact disabled={store.ready||!!store.busy} busy={store.busy==="catalog"} onClick={done=>void store.install("catalog",done)}>
    {store.ready?<Check size={15}/>:<Download size={15}/>}{store.ready?t("已就绪","Ready","準備完了"):t("下载工具资源","Download catalog","リソースを取得")}</UiButton>
  </section>
}
export function ToolShelf({open,resources,initial}:{open:(id:string)=>void;resources:()=>void;initial:string}){
  const store=useTools(),t=useText(),{language}=useLanguage();
  const [id,select]=useState(initial);
  const [prompt,show]=useState(true);
  if(!store.ready){
    if(store.busy)return <p role="status">{t("正在检查工具…","Checking tools…","ツールを確認中…")}</p>;
    const title=t("要使用工具请先下载工具相关资源","Download the catalog to use Tools","まずツール用リソースを取得してください");
    const label=t("前往资源页","Open Resources","リソースへ");
    return <section className="primary-panel tool-catalog"><h2>{title}</h2>
      <UiButton onClick={resources}>{label}</UiButton>
      <ConfirmDialog open={prompt} config={{id:"tools-first",title,allowRemember:false,confirmLabel:label,
        message:t("先查看每个工具的用途和配置要求，再安装需要的工具。","Review each tool before choosing what to install.","説明と必要環境を確認して、必要なツールだけを導入できます。")}}
        onConfirm={resources} onCancel={()=>show(false)}/></section>
  }
  const info=store.catalog[id]?.[language];
  const installed=store.installed.includes(id);
  return <section className="primary-panel tool-shelf">
    <UiButton disabled={!installed} onClick={()=>open(id)}>
      <ArrowUpRight size={15}/>{t("打开工具","Open tool","ツールを開く")}
    </UiButton>
    <div className="tool-switch">{Object.entries(store.catalog).map(([key,entry])=>{
      const Icon=store.installed.includes(key)?Check:Plus;
      return <button type="button" className={"button button-"+(key===id?"primary":"secondary")} key={key}
        aria-pressed={key===id} onClick={()=>select(key)}><Icon size={15}/>{entry[language][0]}</button>
    })}</div>
    {info&&<><h2>{info[0]}</h2><p>{info[1]}</p>
      <dl><dt>{t("所需配置","Requirements","必要な環境")}</dt><dd>{info[2]}</dd>
      <dt>{t("使用说明","How to use","使い方")}</dt><dd>{info[3]}</dd></dl>
      {installed ? <button type="button" className="button button-secondary" disabled>
        <Check size={15}/>{t("已下载","Downloaded","ダウンロード済み")}
      </button> : <UiButton key={id} disabled={!!store.busy} busy={store.busy===id}
        onClick={done=>void store.install(id,done)}>
        <Download size={15}/>{store.busy===id?t("下载中…","Downloading…","ダウンロード中…"):store.upgrade?.includes(id)?t("更新工具","Update tool","ツールを更新"):t("下载工具","Download tool","ツールをダウンロード")}
      </UiButton>}</>}
    {store.error&&<Failure/>}
  </section>
}
