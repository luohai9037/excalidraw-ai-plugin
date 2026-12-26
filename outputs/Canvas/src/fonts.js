import {FONT_FAMILY,LocalFonts} from "@excalidraw/excalidraw";

export const presets=[
  ["宋体","Songti SC"],["仿宋","STFangsong"],["楷体","Kaiti SC"],["行楷","Xingkai SC"],
  ["魏碑","Weibei SC"],["报隶","Baoli SC"],["隶变","Libian SC"],["圆体","Yuanti SC"],
  ["黑体","Heiti SC"],["苹方","PingFang SC"],["兰亭黑","Lantinghei SC"],["冬青黑体","Hiragino Sans GB"],
  ["手札体","Hannotate SC"],["翩翩体","HanziPen SC"],["娃娃体","Wawati SC"],["雅痞体","Yuppy SC"],
  ["衬线体","Baskerville"],["几何体","Futura"],["等宽体","Menlo"],["英文花体","Snell Roundhand"]
];
const aliases=new Map([...presets,["simsun","Songti SC"],["fangsong","STFangsong"],["kaiti","Kaiti SC"],
  ["simhei","Heiti SC"],["微软雅黑","PingFang SC"],["microsoft yahei","PingFang SC"]]);
const names=new Map(Object.entries(FONT_FAMILY).map(([name,id])=>[id,name]));
const metrics=document.createElement("canvas").getContext("2d");
export const fontName=id=>names.get(id);

export function fontId(value) {
  if(typeof value!=="string"||value.length>500) throw Error("字体名称无效");
  const families=value.split(",").map(part=>part.trim().replace(/^(['"])(.*)\1$/,"$2"));
  if(families.some(name=>!/^[-\p{L}\p{N} _\.]{1,96}$/u.test(name)||name in Object.prototype)) throw Error("字体名称无效");
  const name=families.map(family=>aliases.get(family.toLowerCase())||family).join(", ");
  if(Object.hasOwn(FONT_FAMILY,name)) return FONT_FAMILY[name];
  if(names.size>=512) throw Error("本页字体过多，请刷新后重试");
  let hash=0;
  for(const char of name) hash=(Math.imul(hash,31)+char.codePointAt(0))>>>0;
  const id=2000+hash;
  if(names.has(id)) throw Error("字体编号冲突，请更换字体");
  metrics.font=`1000px ${name}`;
  const {fontBoundingBoxAscent:ascender,fontBoundingBoxDescent:descent}=metrics.measureText("永Ag");
  FONT_FAMILY[name]=id;
  names.set(id,name);
  LocalFonts.register(name,{local:true,fallback:families.length>1,
    metrics:{unitsPerEm:1000,ascender,descender:-descent,lineHeight:1.25}},{uri:"local:"});
  return id;
}

for(const [,name] of presets) fontId(name);

export function saveFonts(elements) {
  return elements.map(item=>{
    if(item.type!=="text") return item;
    const family=fontName(item.fontFamily);
    if(item.fontFamily<2000&&!item.customData?.localFont) return item;
    return {...item,customData:{...item.customData,localFont:item.fontFamily>=2000?family:undefined}};
  });
}

export function restoreFonts(elements) {
  for(const item of elements) {
    if(item.type==="text"&&item.fontFamily>=2000&&item.customData?.localFont) {
      try {item.fontFamily=fontId(item.customData.localFont)}
      catch {item.fontFamily=FONT_FAMILY.Helvetica}
    }
  }
  return elements;
}
