// Pure draft operations: server remains the final authority for every registration.
export function moveTiles(groups, ids, destination, lockedCount=0, insertAt=null) {
  const moving=[...new Set(ids)];
  if(!moving.length)return groups;
  const set=new Set(moving);
  if(groups.slice(0,lockedCount).some(g=>g.some(id=>set.has(id))))return groups;
  if(Number.isInteger(destination)&&(destination<lockedCount||!groups[destination]))return groups;
  const out=[];
  for(let k=0;k<groups.length;k++){
    const g=groups[k];
    if(k===destination){
      const index=insertAt===null?g.length:Math.max(0,Math.min(g.length,insertAt));
      const before=g.slice(0,index).filter(id=>!set.has(id));
      const after=g.slice(index).filter(id=>!set.has(id));
      out.push([...before,...moving,...after]);
    }else{
      const remaining=g.filter(id=>!set.has(id));
      if(remaining.length)out.push(remaining);
    }
  }
  if(destination==='new')out.push(moving);
  return out;
}
// Pack all melds into the fixed play surface, shrinking tiles only if needed.
export function boardTileSize(groups,width=1200,height=270){
  for(let size=42;size>=12;size--){
    let x=0,rows=1;
    for(const g of groups){
      const w=Math.min(width,Math.max(50,g.length*(size+3)+17));
      if(x&&x+w>width){rows++;x=0;}
      x+=w+8;
    }
    if(rows*(Math.round(size*1.22)+28)<=height)return size;
  }
  return 12;
}
export function rackTileSize(count,width=1190){return Math.max(12,Math.min(39,Math.floor(width/Math.max(1,Math.ceil(count/2)))-5));}
