import http from 'node:http'
import {readFileSync} from 'node:fs'
import {randomBytes,timingSafeEqual,createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
const secret=process.env.PHRASE
if(!secret || secret.trim().length<20) throw Error('Set PHRASE to a long private phrase (20+ characters)')
const db=new DatabaseSync(process.env.DB||'circle.db')
db.exec("CREATE TABLE IF NOT EXISTS directory(rev INTEGER, body TEXT); INSERT INTO directory SELECT 0, '{\"people\":[],\"links\":[]}' WHERE NOT EXISTS(SELECT 1 FROM directory)")
const sessions=new Map(), attempts=new Map()
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date()).replaceAll('-','')
const hash=x=>createHash('sha256').update(x).digest()
const page=readFileSync('index.html')
const secure=!!process.env.PUBLIC_ORIGIN
http.createServer(async(req,res)=>{
 const send=(status,value)=>{res.writeHead(status,{'Content-Type':typeof value==='object'?'application/json':'text/plain'});res.end(typeof value==='object'?JSON.stringify(value):value)}
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
 res.setHeader('X-Content-Type-Options','nosniff')
 const token=req.headers.cookie?.match(/(?:^|; )circle=([a-f0-9]+)/)?.[1]
 const today=day()
 const ok=sessions.get(token)===today
 if(req.method==='GET'){
 if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(page)}
 if(req.url==='/check')return send(ok?200:401,'')
 if(req.url!='/data')return send(404,'Missing')
 return ok?send(200,db.prepare('SELECT * FROM directory').get()):send(401,'Locked')
 }
 if(req.method!=='POST'||req.headers.origin!==(process.env.PUBLIC_ORIGIN||'http://'+req.headers.host)||req.headers['content-type']!=='application/json')return send(403,'Forbidden')
 if(!ok&&req.url!='/login')return send(401,'Locked')
 try{
 let body=''
 req.setEncoding('utf8')
 for await(const chunk of req){body+=chunk;if(body.length>(req.url==='/login'?512:16000000))return send(413,'Too large')}
 const data=JSON.parse(body)
 if(req.url==='/login'){
 const ip=req.socket.remoteAddress, now=Date.now()
 const recent=(attempts.get(ip)||[]).filter(t=>now-t<60000)
 if(recent.length>=10)return send(429,'Wait one minute')
 if(!timingSafeEqual(hash(String(data.password)),hash(secret+'-'+today))){attempts.set(ip,[...recent,now]);return send(401,'Wrong password')}
 for(const [k,v] of sessions)if(v!==today)sessions.delete(k)
 const key=randomBytes(32).toString('hex')
 sessions.set(key,today)
 res.setHeader('Set-Cookie','circle='+key+'; Path=/; HttpOnly; SameSite=Strict'+(secure?'; Secure':''))
 return send(200,'OK')
 }
 if(req.url==='/logout'){sessions.delete(token);return send(200,'OK')}
 if(req.url!='/data')return send(404,'Missing')
 const {people,links}=data
 if(![people,links].every(list=>Array.isArray(list)&&list.every(row=>row&&Object.values(row).every(x=>typeof x==='string')&&/^[a-z0-9-]+$/i.test(row.id))))return send(400,'Invalid record')
 const ids=new Set(people.map(p=>p.id))
 if(ids.size!==people.length||people.some(p=>!p.name)||links.some(l=>!ids.has(l.a)||!ids.has(l.b)||!['1','2','3','4','5'].includes(l.level)))return send(400,'Invalid details')
 const changed=db.prepare('UPDATE directory SET rev=rev+1,body=? WHERE rev=?').run(JSON.stringify({people,links}),data.rev).changes
 return changed?send(200,'OK'):send(409,'Someone else saved changes. Reload before editing again.')
 }catch{send(400,'Unable to save')}
}).listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1')
