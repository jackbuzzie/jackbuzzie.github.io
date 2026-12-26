// Drive server: multiplayer rooms (car positions are passed on, not stored) and the race leaderboard (D1).
//   WebSocket /room/CODE?name=Jack[&new=1]
//   GET /race?traffic=1|0 | POST /race {name, time, traffic}
import {DurableObject} from 'cloudflare:workers';

const ORIGINS = [/^https:\/\/(www\.)?jackbuzzie\.com$/, /^https:\/\/jackbuzzie\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const MAX_PLAYERS = 8;

// The same name filter as the quizzes (quizzes/api/src/index.js), including the "blocked" table
// Name filter. Letters are normalised first (accents stripped, 0→o, 1→i, 3→e, 4→a, 5/$→s, 7→t, @→a).
// ANYWHERE words are blocked inside other words; WHOLE words only when they stand alone ("Dickson" is fine).
const ANYWHERE = ['fuck','shit','cunt','bitch','nigg','faggot','fagot','retard','whore','slut','bastard','twat',
  'nazi','hitler','kike','chink','gook','tranny','wetback','paedo','penis','vagina','dildo','jizz','molest','porn'];
const WHOLE = ['ass','arse','asshole','dick','dicks','cock','cocks','cum','tit','tits','fag','fags','prick','anal','anus',
  'knob','kkk','piss','rape','raped','rapist','pedo','pedos','paki','pakis','coon','coons','spic','spics','wank','wanker'];
const norm = t => String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/0/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't');
let extra = {at: 0, words: []};
async function badName(db, name) {
  if (Date.now() - extra.at > 60000) {
    const {results} = await db.prepare('SELECT word FROM blocked').all();
    extra = {at: Date.now(), words: results.map(r => norm(r.word).replace(/[^a-z]/g, '')).filter(Boolean)};
  }
  const n = norm(name), squashed = n.replace(/[^a-z]/g, ''), words = n.split(/[^a-z]+/).filter(Boolean);
  return ANYWHERE.concat(extra.words).some(w => squashed.includes(w)) || words.some(w => WHOLE.includes(w));
}


const clean = n => String(n || '').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16);

// refusals are sent over the socket, so the game can say why
function refuse(err) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept(); server.send(JSON.stringify({err})); server.close(1000);
  return new Response(null, {status: 101, webSocket: client});
}

export class Room extends DurableObject {
  async fetch(req) {
    const url = new URL(req.url), name = clean(url.searchParams.get('name'));
    const others = this.ctx.getWebSockets().filter(w => w.readyState === 1);
    if (url.searchParams.get('new') === '1' ? others.length : !others.length)
      return refuse(others.length ? 'That code is taken. Try creating again.' : 'No room with that code.');
    if (others.length >= MAX_PLAYERS) return refuse('That room is full.');
    if (!name) return refuse('Enter a nickname.');
    if (await badName(this.env.DB, name)) return refuse('Choose a different nickname.');
    const [client, server] = Object.values(new WebSocketPair());
    const me = {id: crypto.randomUUID().slice(0, 8), name};
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(me);
    server.send(JSON.stringify({ok: 1, players: others.map(w => w.deserializeAttachment())}));
    this.send(server, {join: me});
    return new Response(null, {status: 101, webSocket: client});
  }
  send(from, msg) {
    const s = JSON.stringify(msg);
    for (const w of this.ctx.getWebSockets()) if (w !== from && w.readyState === 1) w.send(s);
  }
  webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 200) return;
    let m; try { m = JSON.parse(data) || {}; } catch { return; }
    const {p, race, done} = m, {id} = ws.deserializeAttachment();
    if (race === 1) return this.send(ws, {id, race: 1});
    if (Number.isFinite(done)) return this.send(ws, {id, done});
    if (!Array.isArray(p) || p.length !== 6 || !p.every(Number.isFinite)) return;
    const me = ws.deserializeAttachment();
    me.p = p; ws.serializeAttachment(me);
    this.send(ws, {id: me.id, p});
  }
  webSocketClose(ws) { this.send(ws, {left: ws.deserializeAttachment().id}); try { ws.close(1000); } catch {} }
  webSocketError(ws) { this.webSocketClose(ws); }
}

// Comenarra race leaderboards (traffic on and off): each nickname keeps its best time on each. Times come from the browser, so they can be faked;
// the limits only stop impossible times and floods. 88 s is 6.9 km at the fastest car's top speed.
async function race(req, env) {
  const origin = req.headers.get('Origin') || '';
  if (!ORIGINS.some(r => r.test(origin))) return new Response('Forbidden', {status: 403});
  const reply = body => Response.json(body, {headers: {'Access-Control-Allow-Origin': origin, 'Vary': 'Origin'}});
  let traffic = new URL(req.url).searchParams.get('traffic') === '0' ? 0 : 1;
  if (req.method === 'POST') {
    let b; try { b = JSON.parse((await req.text()).slice(0, 200)) || {}; } catch { b = {}; }
    const name = clean(b.name), time = b.time;
    traffic = b.traffic === false ? 0 : 1;
    if (!name) return reply({err: 'Enter a nickname.'});
    if (!Number.isFinite(time) || time < 88 || time > 3600) return reply({err: 'That time cannot be added.'});
    if (await badName(env.DB, name)) return reply({err: 'Choose a different nickname.'});
    const ip = new TextEncoder().encode((req.headers.get('CF-Connecting-IP') || '') + Math.floor(Date.now() / 3600000));
    const key = [...new Uint8Array(await crypto.subtle.digest('SHA-256', ip))].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
    const {n} = await env.DB.prepare('INSERT INTO drive_hits (key, n, date) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n').bind(key, Date.now()).first();
    if (n > 20) return reply({err: 'Too many tries. Try again later.'});
    await env.DB.prepare('DELETE FROM drive_hits WHERE date < ?').bind(Date.now() - 7200000).run();
    await env.DB.prepare('INSERT INTO drive_race (key, name, time, date, traffic) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET name = excluded.name, time = excluded.time, date = excluded.date WHERE excluded.time < drive_race.time')
      .bind(name.toLowerCase() + (traffic ? '' : '\noff'), name, Math.round(time * 10) / 10, Date.now(), traffic).run();
  }
  const {results} = await env.DB.prepare('SELECT name, time FROM drive_race WHERE traffic = ? ORDER BY time, date LIMIT 10').bind(traffic).all();
  return reply({top: results});
}

export default {
  fetch(req, env) {
    if (new URL(req.url).pathname === '/race') return race(req, env);
    const m = new URL(req.url).pathname.match(/^\/room\/([A-Z2-9]{5})$/);
    if (!m || req.headers.get('Upgrade') !== 'websocket') return new Response('Not found', {status: 404});
    if (!ORIGINS.some(r => r.test(req.headers.get('Origin') || ''))) return new Response('Forbidden', {status: 403});
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  },
};
