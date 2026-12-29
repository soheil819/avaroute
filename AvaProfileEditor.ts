/** Preserve credentials, raw query escapes and unedited URI parts exactly.
 * Encoded profiles and JSON use the full configuration editor instead. */
export type EditableUri={prefix:string;userinfo:string;host:string;port:string;suffix:string};
export function editableUri(value:string):EditableUri|null{
  const match=/^([a-z][a-z0-9+.-]*:\/\/)((?:[^@/?#\s]*@)?)(\[[^\]\s]+\]|[^:/?#\s]*):(\d{0,5})([/?#][\s\S]*)?$/i.exec(value);
  if(!match)return null;
  return {prefix:match[1],userinfo:match[2],host:match[3],port:match[4],suffix:match[5]||''};
}
export function updateEditableUri(uri:EditableUri,change:Partial<Pick<EditableUri,'host'|'port'|'suffix'>>):string{
  const next={...uri,...change};
  return next.prefix+next.userinfo+next.host+':'+next.port+next.suffix;
}
