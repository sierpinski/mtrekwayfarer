// Natural-language order parser. Turns "Computer, raise shields and launch all torpedoes" into intents.
const NUM = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

export function normalize(text) {
  let t = ' ' + text.toLowerCase().replace(/[^a-z0-9\s.-]/g, ' ').replace(/-/g, ' ') + ' ';
  t = t.replace(/\b(warp|factor)\s+(to|too)\s*$/g, '$1 two').replace(/\bwarp factor\b/g, 'warp').replace(/\bfor torpedo/g, 'four torpedo');
  t = t.replace(/\b(fazer|phaser|laser|faser)s?\b/g, 'phasers').replace(/\btorpedos\b|\btorpedoes\b|\btorpedo\b|\btorps?\b/g, 'torpedo');
  t = t.replace(/\bstar ?base\b|\bspace ?station\b|\bstar station\b/g, 'starbase').replace(/\b(closes|close by|near by|nearby|near)\b(?! miss)/g, 'nearest');
  t = t.replace(/\bsheilds?\b|\bshield\b/g, 'shields').replace(/\bhale\b|\bhail\b/g, 'hail');
  // number words -> digits
  const toks = t.trim().split(/\s+/), out = [];
  let i = 0;
  while (i < toks.length) {
    if (toks[i] in NUM || toks[i] === 'hundred') {
      const seq = [];
      while (i < toks.length && (toks[i] in NUM || toks[i] === 'hundred' || (toks[i] === 'and' && seq.length && (toks[i + 1] in NUM)))) { if (toks[i] !== 'and') seq.push(toks[i]); i++; }
      const vals = seq.map(w => w === 'hundred' ? 'H' : NUM[w]);
      if (vals.length >= 3 && vals.every(v => v !== 'H' && v < 10)) { out.push(vals.join('')); continue; } // "two seven zero"
      const nums = []; let cur = null;
      for (const v of vals) {
        if (v === 'H') cur = (cur || 1) * 100;
        else if (cur === null) cur = v;
        else if (cur >= 100 && cur % 100 === 0 && v < 100) cur += v;
        else if (cur >= 20 && cur % 10 === 0 && v < 10) cur += v;
        else { nums.push(cur); cur = v; }
      }
      if (cur !== null) nums.push(cur);
      out.push(...nums.map(String));
    } else out.push(toks[i++]);
  }
  return out.join(' ').replace(/^(computer|vesta|ok|okay|hey)\s+/, '').replace(/\b(please|now|immediately|mister|miss|ensign)\b/g, '').replace(/\s+/g, ' ').trim();
}

const R = (re, f) => ({ re, f });
const RULES = [
  R(/\b(help|what can i say|list commands|commands)\b/, () => ({ k: 'help' })),
  // multiplayer (message bodies are handled before parsing, from the raw text)
  R(/\b(multiplayer|wayfarers( menu)?|leaderboards?|leader board|high ?scores?|top (lists?|captains|players|scores)|who is (online|playing)|other captains)\b/, () => ({ k: 'mp' })),
  R(/\b(?:offer (?:a )?team(?: up)?(?: to| with)?|invite|team up with|form (?:a )?team with|propose (?:a )?team (?:to|with))\s+(?:captain\s+)?(.+?)(?:\s+to (?:join )?(?:our |the |a |my )?team)?$/, m => ({ k: 'teamOffer', q: m[1] })),
  R(/\b(accept|join)\b.*\b(team|invitation|invite)\b/, () => ({ k: 'teamReply', v: true })),
  R(/\b(reject|decline|refuse|ignore)\b.*\b(team|invitation|invite|offer)\b/, () => ({ k: 'teamReply', v: false })),
  R(/\b(disband|dissolve|break up)( the| our| my)? team\b/, () => ({ k: 'teamDisband' })),
  R(/\b(leave|quit|exit)( the| our| my)? team\b/, () => ({ k: 'teamLeave' })),
  R(/\bunblock\s+(?:captain\s+)?(.+)/, m => ({ k: 'unblock', q: m[1] })),
  R(/\bblock\s+(?:captain\s+)?(.+)/, m => ({ k: 'block', q: m[1] })),
  R(/\b(course|go|head|fly|take us|navigate|warp|coordinates)\b.*\b(message|sender|messenger)\b/, () => ({ k: 'msgCourse' })),
  R(/\b(recover|collect|claim|salvage|pick up|get)\b.*\b(credits|money|wreck|cache)\b|\b(go|head|fly|course)\b.*\bwreck\b/, () => ({ k: 'cache' })),
  R(/\bself destruct\b/, () => ({ k: 'fun', text: 'Self-destruct is disabled on Wayfarer-class hulls, Captain. The Admiralty was very clear about that.' })),
  R(/\bcloak/, () => ({ k: 'fun', text: 'We have no cloaking device, Captain. The Treaty of Cinder Gate forbids them anyway.' })),
  R(/\btractor beam\b/, () => ({ k: 'fun', text: 'Our tractor emitters have not been installed yet. I have filed a complaint.' })),
  R(/\b(tea|coffee|earl grey)\b/, () => ({ k: 'fun', text: 'I am a warship intelligence, Captain, not a beverage dispenser. The galley is on deck two.' })),
  R(/\b(escorts?|wing|wingmen|support ships?|drones?|squadron)\b.*\b(attack|engage|go get|take out|fire)\b/, () => ({ k: 'escorts', v: 'attack' })),
  R(/\b(escorts?|wing|wingmen|support ships?|drones?|squadron)\b.*\b(hold|stay|stand by|wait|stop)\b/, () => ({ k: 'escorts', v: 'hold' })),
  R(/\b(escorts?|wing|wingmen|support ships?|drones?|squadron)\b.*\b(follow|form up|regroup|return|defend|protect)\b/, () => ({ k: 'escorts', v: 'follow' })),
  R(/\b(fire at will|weapons free|free fire|open fire at will|auto ?fire( on)?|automatic fire)\b/, () => ({ k: 'fireAtWill', v: true })),
  R(/\b(hold fire|cease fire|weapons hold|stop firing|auto ?fire off)\b/, () => ({ k: 'fireAtWill', v: false })),
  R(/\b(auto(matic)? ?defen[cs]e|auto ?red alert)\b\s*(on|off|enable|disable|engaged|disengaged)?/, m => ({ k: 'autoDef', v: !/off|disable|disengaged/.test(m[3] || 'on') })),
  R(/\b(balance|equali[sz]e|reset|normal)\b.*\bpower\b|\bpower\b.*\b(balanced|normal)\b/, () => ({ k: 'power', v: 'balanced' })),
  R(/\b(divert|reroute|route|transfer|all|more|give me|boost|maximum|max)\b.*\bpower\b.*\b(shields|weapons|phasers|engines|thrusters|impulse)\b|\b(reinforce|boost) (the )?(shields|weapons|engines)\b/, m => {
    const w = m[2] || m[5]; return { k: 'power', v: /shield/.test(w) ? 'shields' : /weapon|phaser/.test(w) ? 'weapons' : 'engines' };
  }),
  R(/\b(retreat|get us out of here|run away|flee|withdraw|break off|disengage(?! shields| warp)|fall back|bug out)\b/, () => ({ k: 'retreat' })),
  R(/\b(evasive( maneuvers?| action| pattern)?|evade|dodge)\b/, () => ({ k: 'evasive' })),
  R(/\b(follow|tail|shadow|escort)\b\s*(the |that )?(.*)/, m => ({ k: 'follow', q: m[3] || 'target' })),
  R(/\b(speed up|faster|increase speed|more speed|accelerate|pick up the pace)\b/, () => ({ k: 'speed', v: 0.25 })),
  R(/\b(slow down|slower|reduce speed|decelerate|ease off|less speed)\b/, () => ({ k: 'speed', v: -0.25 })),
  R(/\b(full speed|maximum speed|max speed|top speed|flank speed)\b/, () => ({ k: 'fullspeed' })),
  R(/^(go |move )?(forward|ahead|straight ahead|onward)$/, () => ({ k: 'throttle', v: 0.5 })),
  R(/\b(red alert|battle stations|general quarters)\b/, () => ({ k: 'alert', v: 'red' })),
  R(/\byellow alert\b/, () => ({ k: 'alert', v: 'yellow' })),
  R(/\b(stand down|cancel (red |yellow )?alert|condition green|green alert|secure from)\b/, () => ({ k: 'alert', v: 'green' })),
  R(/\b(lower|drop|down|disable|deactivate|disengage)\b.*\bshields\b|\bshields (down|off|lower)\b/, () => ({ k: 'shields', v: false })),
  R(/\b(raise|up|activate|energi[sz]e|enable|engage|put up|shields up)\b.*\bshields\b|\bshields\b.*\b(up|on|raise)\b|^shields$/, () => ({ k: 'shields', v: true })),
  R(/\b(fire|launch|shoot|release)\b.*\b(all|full spread|spread|volley|everything|salvo)\b.*\btorpedo|\b(all|full spread of|spread of) torpedo|\btorpedo (spread|volley|salvo)\b/, () => ({ k: 'torp', n: 'all' })),
  R(/\b(fire|launch|shoot)\b\s*(\d)?\s*(photon |quantum |plasma )?torpedo|^torpedo\b/, m => ({ k: 'torp', n: +m[2] || 1 })),
  R(/\b(fire|shoot|engage)\b.*\b(phasers|beams?|weapons|lances?)\b|^phasers$|^fire$|^open fire\b/, () => ({ k: 'phaser' })),
  R(/\b(attack|intercept|pursue|go after|chase|engage the (enemy|target|hostiles?|pirates?))\b\s*(the\s+)?(.*)/, m => ({ k: 'attack', q: m[4] || '' })),
  R(/\b(target|lock on( to)?|lock onto|lock|select|acquire)\s+(the\s+)?(.*)/, m => ({ k: 'target', q: m[4] || 'nearest hostile' })),
  R(/\b(scan|analy[sz]e|sensor sweep|what is that|identify)\b\s*(the )?(.*)/, m => ({ k: 'scan', q: m[3] })),
  R(/\b(all stop|full stop|stop engines|halt|stop the ship|stop)\b/, () => ({ k: 'stop' })),
  R(/\b(drop out of warp|disengage warp|exit warp|slow to impulse|drop to impulse)\b/, () => ({ k: 'throttle', v: 0.5 })),
  R(/\bwarp (\d)\b|\bengage warp (\d)\b|\bgo to warp (\d)\b/, m => ({ k: 'warp', n: +(m[1] || m[2] || m[3]) })),
  R(/\b(maximum warp|max warp|full warp)\b/, () => ({ k: 'warp', n: 9 })),
  R(/\b(full|half|quarter|one third|two thirds|1 third|2 thirds|1 quarter|3 quarter|three quarter|slow|dead slow|ahead)?\s*impulse\b|\bahead (full|slow|half)\b/, m => {
    const w = (m[1] || m[2] || 'full').trim();
    const v = { full: 1, half: 0.5, quarter: 0.25, '1 quarter': 0.25, 'one third': 0.33, '1 third': 0.33, 'two thirds': 0.66, '2 thirds': 0.66, '3 quarter': 0.75, 'three quarter': 0.75, slow: 0.2, 'dead slow': 0.1, ahead: 1 }[w] ?? 1;
    return { k: 'throttle', v };
  }),
  R(/\b(heading|bearing|course)\s+(\d{1,3})\s+mark\s+(minus |negative |down |-)?(\d{1,2})(?:\s(\d))?\b/, m => ({ k: 'heading', v: +m[2] % 360, mark: (m[3] ? -1 : 1) * Math.min(80, m[5] && +m[4] < 10 ? +m[4] * 10 + +m[5] : +m[4]) })), // "mark three zero" = 30
  R(/\b(heading|bearing|course)\s+(\d{1,3})\b/, m => ({ k: 'heading', v: +m[2] % 360 })),
  R(/\b(level off|level out|level flight|return to the plane|zero pitch)\b/, () => ({ k: 'level' })),
  R(/\b(climb|ascend|pitch up|nose up|pull up)\b\s*(\d{1,2})?/, m => ({ k: 'pitchBy', v: +m[2] || 30 })),
  R(/\b(dive|descend|pitch down|nose down)\b\s*(\d{1,2})?/, m => ({ k: 'pitchBy', v: -(+m[2] || 30) })),
  R(/\b(set|plot|lay in)( a| the)? course( for| to)?\s+(.*)/, m => ({ k: 'course', q: m[4], engage: true })),
  R(/\b(take (?:us|me)|bring us|get us|go|head|navigate|fly|proceed|warp|jump|move|travel|return|course|set sail)( back| over| on)? (to|toward|towards|for|home)\s*(.*)/, m => ({ k: 'course', q: m[3] === 'home' ? 'home' : m[4], engage: true })),
  R(/\b(come about|turn around|reverse course|about face|1 80)\b/, () => ({ k: 'turnBy', v: 180 })),
  R(/\b(hard )?(left|port|right|starboard)\s*(\d+)?\s*(degrees)?\b.*$|\b(turn|bank|veer|come|steer)\s+(to\s+)?(left|port|right|starboard)\s*(\d+)?/, m => {
    const dir = m[2] || m[7], n = +(m[3] || m[8]) || (m[1] ? 90 : 45);
    return { k: 'turnBy', v: (dir === 'left' || dir === 'port') ? -n : n };
  }),
  R(/^(sector |coordinates? )?(\d{1,3})( by| x| and| dash)? (\d{1,3})$/, m => ({ k: 'course', q: 'sector ' + m[2] + ' ' + m[4], engage: true })),
  R(/^(the )?(nearest|next) (starbase|base|station|port|planet|world|star|system|settled world|inhabited planet)\b.*$/, m => ({ k: 'course', q: m[0], engage: true })),
  R(/\b(engage|make it so|punch it|hit it|lets go|go)\b$/, () => ({ k: 'engage' })),
  R(/\bundock|release (the )?(docking )?clamps|disembark|depart\b/, () => ({ k: 'undock' })),
  R(/\b(dock|docking)\b/, () => ({ k: 'dock' })),
  R(/\b(standard orbit|enter orbit|orbit|make orbit)\b\s*(around |of )?(.*)/, m => ({ k: 'orbit', q: m[3] })),
  R(/\b(close (the )?channel|end transmission|close comm|cut (the )?transmission|cut (the )?channel|terminate|goodbye)\b/, () => ({ k: 'closecomm' })),
  R(/\b(hail|open (a )?(channel|hailing frequencies|comms?)( to| with)?|contact|call)\b\s*(the )?(.*)/, m => ({ k: 'hail', q: m[6] })),
  R(/\b(broadcast|send (a )?message|tell all|all ships)\b\s*(saying|that)?\s*(.*)/, m => ({ k: 'say', text: m[4] })),
  R(/\b(damage report|status report|status|report|how are we|ship status|systems report)\b/, () => ({ k: 'status' })),
  R(/\b(where are we|location|position|what sector)\b/, () => ({ k: 'where' })),
  R(/\b(galaxy map|star map|star chart|map|charts?)\b/, () => ({ k: 'map' })),
  R(/\b(accept|take)( the)? (\w+ )?(mission|job|contract|work)\b\s*(\d)?/, m => ({ k: 'accept', n: +m[5] || (m[3] && { first: 1, second: 2, third: 3, '1': 1, '2': 2, '3': 3 }[m[3].trim()]) || 1 })),
  R(/\b(abandon|cancel|drop)( the)? (mission|contract|job)\b/, () => ({ k: 'abandon' })),
  R(/\b(missions?|jobs?|contracts?|any work|bounties|what work)\b/, () => ({ k: 'missions' })),
  R(/\b(buy|purchase|acquire|order|commission|restock|refill|rearm|repair)\b\s*(a |an |the |some )?(.*)/, m => ({ k: 'buy', q: (/restock|refill|rearm/.test(m[1]) ? 'torpedo ' : m[1] === 'repair' ? 'repair ' : '') + m[3] })),
  R(/\b(market|shop|store|trade|what do you sell|what can we buy|browse)\b/, () => ({ k: 'market' })),
  R(/\b(residen(ce|cy)|register here|make this (our |my )?home|set home)\b/, () => ({ k: 'residency' })),
  R(/\b(tell me about|who are|what are|history of|information on|what do you know about|lore|codex)\s*(the )?(.*)/, m => ({ k: 'lore', q: m[3] })),
  R(/\b(view|camera|screen|viewscreen)\b\s*(tactical|top|overhead|chase|forward|rear|behind|cinematic|free)/, m => ({ k: 'view', v: m[2] })),
  R(/\b(on screen|magnify)\b/, () => ({ k: 'view', v: 'target' })),
  R(/\b(thank you|thanks|good job|well done)\b/, () => ({ k: 'fun', text: 'You are welcome, Captain.' })),
  R(/\b(hello|hi|good morning|good evening)\b/, () => ({ k: 'fun', text: 'Hello, Captain. All systems are standing by for your orders.' })),
];

export function parse(text) {
  const n = normalize(text);
  if (!n) return [];
  // split compound orders, but keep "all stop and" intact for combined parses
  const parts = n.split(/\s+(?:and then|and|then|also)\s+|[.;]\s*/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    for (const r of RULES) { const m = p.match(r.re); if (m) { out.push({ ...r.f(m), raw: p }); break; } }
  }
  return out;
}
