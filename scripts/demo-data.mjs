const types=['Friends','Dating','Roommates','Classmates','Family','Conflict','Acquaintances']
export function samples() {
 let people, links
 people=['Mina Park','Leo Silva','Aya Mori','Noah Chen','Isla Reed','Sam Lee','Iris Tan','Alex Rao','Kai Hill','Nora Kim','Theo Lim','Maya Xu'].map((name,i)=>({name,id:String(i),room:'A-'+(i>=10?253:301+Math.floor(i/2)),year:i%3?'2026':'2025',sid:'DEMO'+(120-i),country:['Korea','Brazil','Japan','China','Canada','Singapore'][i%6],birthday:(i%4===0?'02':i%4===1?'11':'08')+'-'+(12+i),major:['Electrical Engineering','Mechanical Engineering','Physics'][i%3],gender:i%2?'Male':'Female',notes:i?'':'Plays jazz piano on Fridays.'}))
 links=['01','02','12','13','34','45','35','56','67','78','68','89','9a','ab','b9'].map(([a,b],i)=>({a:parseInt(a,16)+'',b:parseInt(b,16)+'',id:'l'+i,type:types[i%5===1?1:i%3===0?2:0],level:String(i%5+1)}))
 return { people, links }
}
