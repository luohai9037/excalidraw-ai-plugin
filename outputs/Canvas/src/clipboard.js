const svgType="image/svg+xml";
const dataPrefix=/^data:image\/svg\+xml(?:;[^,]*)?,/i;
export const isSvgFile=file=>/\.svg$/i.test(file.name)||file.type.split(";")[0]===svgType;

function sourceBlob(source) {
  const prefix=source.match(dataPrefix)?.[0];
  if(prefix) {
    if(source.length>48000000) throw Error("请选择 12 MB 以内的 SVG");
    const payload=source.slice(prefix.length);
    try {
      source=/;base64,/i.test(prefix)
        ?Uint8Array.from(atob(payload),char=>char.charCodeAt(0))
        :decodeURIComponent(payload);
    } catch {throw Error("SVG 数据地址无法解码")}
  }
  return new Blob([source],{type:svgType});
}

function fromText(text) {
  const fenced=text.match(/^```(?:svg|xml|html)?\s*\n([\s\S]*?)\n```$/i);
  const source=fenced?fenced[1].trim():text;
  if(dataPrefix.test(source)) return sourceBlob(source);
  if(!source.startsWith("<")||!/<svg(?:\s|\/?>)/i.test(source)) return null;
  let start=source;
  while(true) {
    const header=start.match(/^(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype\s+svg\b[^>]*>)\s*/i);
    if(!header) break;
    start=start.slice(header[0].length);
  }
  return /^<svg(?:\s|\/?>)/i.test(start)?sourceBlob(source):null;
}

function fromHtml(html) {
  if(!/<svg[\s>]|data:image\/svg\+xml|&lt;svg[\s>]/i.test(html)||html.length>48000000) return null;
  const template=document.createElement("template");
  template.innerHTML=html;
  const fragment=template.content;
  fragment.querySelectorAll("script,noscript").forEach(node=>node.remove());
  for(const style of fragment.querySelectorAll("style")) {
    if(style.namespaceURI!=="http://www.w3.org/2000/svg"||!style.closest("svg")) style.remove();
  }
  const images=fragment.querySelectorAll("svg,img");
  if(!images.length) return fromText(fragment.textContent.trim());
  const roots=[...images].filter(node=>!node.parentElement?.closest("svg"));
  if(roots.length!==1) return null;
  const [image]=roots;
  image.remove();
  if(fragment.textContent.trim()) return null;
  if(image.localName==="svg") return sourceBlob(new XMLSerializer().serializeToString(image));
  const url=image.getAttribute("src")||"";
  return dataPrefix.test(url)?sourceBlob(url):null;
}

export function clipboardSvg(data) {
  const plain=data.getData("text/plain").trim();
  if(/^\{\s*"type"\s*:\s*"excalidraw(?:-api)?\/clipboard"/.test(plain)) return null;
  const files=Array.from(data.files).filter(isSvgFile);
  if(files.length>1) throw Error("每次请粘贴一张 SVG");
  if(files.length) return files[0];
  const svg=data.getData(svgType).trim();
  if(svg) return sourceBlob(svg);
  return fromText(plain)||fromHtml(data.getData("text/html"));
}
