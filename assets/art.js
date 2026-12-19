// Original city silhouettes. Use the same sky, light and atmospheric layers across views.
const icons = {
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  calendar:'M7 2v4m10-4v4M3 10h18M5 4h14q2 0 2 2v13q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M8 14h2m4 0h2m-8 3h2',
  compare:'M4 20V9h4v11zm6 0V4h4v16zm6 0v-7h4v7z',
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  bell:'M4 17q2-2 2-7a6 6 0 0 1 12 0q0 5 2 7zM10 20a2.3 2.3 0 0 0 4 0M12 2v2',
  moon:'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12l1 1M5 19l1-1M18 6l1-1',
  pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  chevron:'m6 9 6 6 6-6',arrow:'M4 12h15m-6-6 6 6-6 6',
  refresh:'M21 10a9 9 0 0 0-15-5L3 8m0-6v6h6M3 14a9 9 0 0 0 15 5l3-3m0 6v-6h-6',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.2',
  close:'M6 6l12 12M6 18 18 6',check:'m4 12 5 5L20 6',
  drop:'M12 2C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-13ZM8.5 15q.3 2 2 2.5',
  wind:'M3 8h10a3 3 0 1 0-3-3M2 12h17a2.6 2.6 0 1 0-2.3-4M5 16h9a3 3 0 1 1-3 3',
  pressure:'M3 18a10 10 0 1 1 18 0H3Zm7-3 7-7-4 8M5 12h1m6-7v1m6 6h1',
  rain:'M5 15a4 4 0 0 1 1-8 6 6 0 0 1 11.7 2 3.5 3.5 0 0 1 1 6M9 14l-2 5m7-5-3 8m7-5-1 3',
  low:'M12 4v16m-6-6 6 6 6-6',high:'M12 20V4m-6 6 6-6 6 6',
  avg:'M2 12h5l3-8 4 16 3-8h5',alert:'M12 3 2 21h20ZM12 9v5m0 3v.2'
};
export function icon(name) {
  return `<svg viewBox="0 0 24 24" class="ico" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}

export function face(i) {
  const mouth = ['M7 13q5 8 10 0','M8 14q4 4 8 0','M8 15h8','M8 16q4-4 8 0','M7 17q5-7 10 0','M7 17q5-7 10 0'][i];
  return `<svg viewBox="0 0 24 24" class="ico" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M8.7 9v1m6.6-1v1${mouth}"/></svg>`;
}

export function condition(code, daylight) {
  if (code == null) return 'Weather readings';
  if (code >= 95) return 'Thunderstorms';
  if (code >= 85 || (code >= 71 && code < 80)) return 'Snow';
  if (code >= 80) return 'Showers';
  if (code >= 61) return 'Rain';
  if (code >= 51) return 'Drizzle';
  if (code >= 45) return 'Fog';
  return [daylight === 0 ? 'Clear night' : 'Clear sky','Mostly clear','Partly cloudy','Overcast'][code] || 'Cloudy';
}

let sequence = 0;
export function weatherArt(code = null, daylight = 1) {
  const id = 'weather' + sequence++;
  const night = daylight === 0;
  const wet = code >= 51;
  const cloud = code !== 0;
  const clear = code == null || code <= 2;
  const glow = night ? '#b7cbff' : '#ffaf25';
  let disk = night
    ? '<path d="M12 -30A33 33 0 1 0 32 12Q-9 13 12-30" fill="url(#moon)"/><path fill="#76a1df" d="M24 -24l3 8 7 3-7 3-3 8-3-8-7-3 7-3Z"/>'
    : `<g stroke="#ffb927" stroke-width="4.5" stroke-linecap="round">${Array.from({length:12},(_,i)=>`<path transform="rotate(${i*30})" d="M0 -32v-5"/>`).join('')}</g><circle r="26" fill="url(#sun)"/>`;
  if (code == null) disk = '<circle r="28" fill="#bfe2ef"/><path d="M-19 0H14a6 6 0 1 0-6-6M-10 8H6a5 5 0 1 1-4 6M-14-9H-5a5 5 0 1 0-5-5" fill="none" stroke="#367ea4" stroke-width="4" stroke-linecap="round"/>';
  const illustration = `<svg class="weather-art" aria-hidden="true" viewBox="0 0 116 100">
    <defs>
      <linearGradient id="sun" x2=".6" y2="1"><stop stop-color="#ffe683"/><stop offset=".6" stop-color="${glow}"/><stop offset="1" stop-color="#ff8f19"/></linearGradient>
      <linearGradient id="moon" x2=".5" y2="1"><stop stop-color="#7898e5"/><stop offset="1" stop-color="#384ca3"/></linearGradient>
      <linearGradient id="cloud" x2=".3" y2="1"><stop stop-color="#fff"/><stop offset=".48" stop-color="#e2f2ff"/><stop offset="1" stop-color="${wet?'#7899c4':'#90bdeb'}"/></linearGradient>
    </defs>
    ${clear ? `<g transform="${cloud && code !== null ? 'translate(40 40) scale(.91)' : 'translate(58 50) scale(1.13)'}">${disk}</g>` : ''}
    ${cloud && code !== null ? `<g transform="${clear?'translate(10 6)':wet?'translate(-3 -12)':'translate(-4 -3)'}"><path d="M34 81a17 17 0 1 1 2-34 26 26 0 0 1 50 2 16 16 0 1 1 0 32Z" fill="url(#cloud)" stroke="#b7d9f0" stroke-width=".9"/><path d="M39 48q6-20 25-18" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/></g>` : ''}
    ${code>=95 ? '<path d="M57 57 42 80h14l-6 18 25-28H60l7-13" fill="#ffab1f"/>' : wet ? '<path d="M37 77l-5 11m24-11-6 16m25-16-5 11" stroke="#4d9be1" stroke-width="5" stroke-linecap="round"/>' : ''}
  </svg>`;
  return illustration.replaceAll('id="', 'id="'+id).replaceAll('url(#','url(#'+id);
}

const series = (n, item) => Array.from({length:n}, (_,i)=>item(i)).join('');
const delhi = `
  <g fill="#986852">
    <path d="M542 265l9-123 2-25 4-12 4 12 2 25 9 123Z"/>
    <path d="M557 103V89m-10 75h20m-22 32h24m-27 33h30m-22-88h14" stroke="#875b4b" stroke-width="4"/>
    <path d="M554 116l-6 144h7l3-144Z" fill="#dba077"/>
  </g>
  <g transform="translate(623 95)">
    <path fill="#946049" fill-rule="evenodd" d="M14 182V48l9-10h117v144h-39v-78a28 28 0 0 0-56 0v78Zm20 1h20v-78a20 20 0 0 1 40 0v78h11v-84a34 34 0 0 0-71 0Z"/>
    <path d="M115 181V58l22-7v130M45 181v-74q0-29 29-29-19 5-19 29v74" fill="#86503e"/>
    <path d="M6 184V57h112v127H94v-79a31 31 0 0 0-62 0v79Z" fill="#d78d5f"/>
    <path fill="#eba56b" d="M11 54h103v16H11zM6 173h26v13H6zm87 0h26v13H93zM10 109h20v61H10zm87 0h18v61H97z"/>
    <path fill="#b56b49" d="M12 107h14v58H12zm87 0h13v58H99z"/>
    <path fill="#f3b678" d="M14 111h11v52H14zm86 0h11v52h-11z"/>
    <path fill="none" stroke="#ad694b" stroke-width="3" d="M28 170v-65a35 35 0 0 1 70 0v65M6 102h26m62 0h25"/>
    <path d="M3 54V22h118v32" fill="#e9a16c"/><path d="M121 22l19 8v24l-19 3" fill="#a7684e"/>
    <path d="M1 22h123l-4 6H5zm-5 29h131l-9 9H5Z" fill="#be774e"/>
    <path d="M2 22h121M-4 51h131m-118-6h107M5 61h115" fill="none" stroke="#ffcc8b" stroke-width="3"/>
    <path d="M5 21V12h25V5h63v7h25v9" fill="#dc915d"/>
    <path d="M30 5h63M6 12h23m64 0h24" fill="none" stroke="#ffca88" stroke-width="3"/>
    <path d="M51 4h21l5-5H46Z" fill="#9a6149"/>
    <path fill="#b97450" d="M12 31h17v11H12zm83 0h17v11H95z"/>
    <text x="62" y="41" text-anchor="middle" fill="#92573e" font-size="10" font-family="Georgia,serif" letter-spacing="3">INDIA</text>
    <g fill="#f6c28c">${series(14,i=>`<rect x="${9+i*7.8}" y="63" width="4" height="5"/>`)}</g>
    <path d="M59 2v-35" stroke="#886555" stroke-width="1.8"/>
    <path fill="#f68640" d="M60-32q13-5 26 0v5q-13-5-26 0Z"/><path fill="#fff" d="M60-27q13-5 26 0v5q-13-5-26 0Z"/><path fill="#419475" d="M60-22q13-5 26 0v5q-13-5-26 0Z"/>
  </g>`;

function kolkata() {
  return `<g stroke="#396374" fill="none">
    <path stroke-width="6" d="M415 250h460M605 285l12-151h24l14 151m98 0 14-151h24l12 151M426 232l203-99 74 38 76-38 87 75"/>
    <path stroke-width="3" d="M420 241l210-86 73 31 74-31 87 68"/>
    ${series(36,i=>{
      const x=427+i*13,y=x<630?232-(x-427)*.48:x<780?134+Math.min(x-630,780-x)*.5:134+(x-780)*.85;
      return `<path d="M${x} 250V${y}l13 18" stroke-width="1.7"/>`;
    })}
    <path d="M617 136l34 109-38-41 29-33-32 72m157-107 34 109-38-41 29-33-32 72" stroke-width="3"/>
  </g><path d="M488 287h75l-14 9h-50Z" fill="#344e54"/><path d="M521 287v-32l-21 28h21" fill="#fff4cd"/>`;
}

function jalore() {
  const tower = (x,y) => `<g transform="translate(${x} ${y})"><path fill="#ac6649" d="M0 0h30l4 72H-4Z"/><path fill="#e8a365" d="M0 0h21v65H-4Z"/>
    <path d="M0-4v8h30v-8" stroke="#f4b676" stroke-width="6" stroke-dasharray="6 3" fill="none"/><path d="M5 18h5v10H5zm10 0h5v10h-5Z" fill="#985840"/></g>`;
  return `<path d="M428 283 545 220 615 185 654 110 710 95 788 165 867 188V310Z" fill="#aa7151"/>
    <path d="M444 281 639 166 820 231 673 129Z" fill="#edb274"/>
    <path d="M519 246V206l105-60V98l122-14v51l114 76v70Z" fill="#ce8249"/>
    <path d="M526 210 638 146l99-13 126 79M630 98l109-13" stroke="#ffc889" stroke-width="9" stroke-dasharray="8 3" fill="none"/>
    ${tower(524,202)}${tower(605,142)}${tower(637,87)}${tower(720,77)}${tower(775,147)}
    <path d="M644 255v-60q22-41 43 0v60" fill="#673f37"/><path d="M731 80V40l35 9-35 9Z" fill="#e45d2c"/>`;
}

function coast() {
  const palm=(x,y,s)=>`<g transform="translate(${x} ${y}) scale(${s})" fill="#286869"><path d="M0 0Q-18-79 8-135Q-8-68 10 0Z"/>
    <g transform="translate(8 -130)">${series(8,i=>`<path transform="rotate(${i*37-135})" d="M0 0Q26-27 55 5L41-2 46 4 30-1 33 3 16-1Z"/>`)}</g></g>`;
  return `<g transform="translate(666 69)"><path d="M0 185 12 37h36l14 148Z" fill="#fff5d6"/>
    <path d="M0 185h62l-3-29H3zm5-55h52l-3-29H8zm5-55h40l-2-29H12z" fill="#de6750"/>
    <path d="M32 38h16l14 147H34Z" fill="#703c36" opacity=".22"/>
    <path d="M5 38h50M15 34V9h30v25M10 9 30-4l20 13Z" fill="#326273" stroke="#326273" stroke-width="5"/>
    <path d="M21 14h18v14H21Z" fill="#ffdc7a"/></g>
    ${palm(787,275,.94)}${palm(823,287,1.23)}${palm(540,276,.7)}
    <path d="M467 279h68l-11 10h-45Z" fill="#874b32"/><path d="M495 275v-51l-24 51h53l-23-39v39Z" fill="#fffde3"/>`;
}

export function skyline(city, code, night) {
  const rain = code >= 51;
  const fog = code === 45 || code === 48;
  const dry = city === 'Jalore';
  const coastView = city === 'Nagapattinam';
  const sky = night ? ['#213b68','#44639a','#e9a78e'] : rain || fog ? ['#9dbbd2','#d3e4e8','#ffdcb9']
    : dry ? ['#a7d6ed','#ffe7c5','#ffbf81'] : ['#83c9f0','#ffefd6','#ffc68c'];
  const wash = night ? '#172d52' : dry ? '#fff0d9' : '#e1f3fc';
  const landmark = city === 'Delhi' ? delhi : dry ? jalore() : coastView ? coast() : kolkata();
  const blocks = series(42,i=>{
    const x=331+i*13, h=15+(i*37%53);
    return `<path d="M${x} 250v-${h}h5v-5h7v5h6v${h}Z"/><path d="M${x+3} ${255-h}v${h-5}" stroke="#fff" stroke-width="2" stroke-dasharray="3 3" opacity=".4"/>`;
  });
  const trees = (y,color,delta)=>series(48,i=>{
    const x=301+i*13;
    if (x>590 && x<785) return '';
    const h=(9+(i*71%19))*(x>776?1.85:1);
    return `<g fill="${color}" transform="translate(${x} ${y+i*delta%12})">
       <path d="M-2 0v-${h}h4V0Z"/><circle cy="-${h}" r="${h*.48}"/><circle cx="-6" cy="-${h*.72}" r="${h*.42}"/><circle cx="7" cy="-${h*.7}" r="${h*.44}"/></g>`;
  });
  return `<svg viewBox="0 0 860 340" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset=".58" stop-color="${sky[1]}"/><stop offset="1" stop-color="${sky[2]}"/></linearGradient>
      <linearGradient id="wash"><stop stop-color="${wash}"/><stop offset=".33" stop-color="${wash}" stop-opacity=".97"/><stop offset=".52" stop-color="${wash}" stop-opacity=".75"/><stop offset=".69" stop-color="${wash}" stop-opacity="0"/></linearGradient>
      <radialGradient id="glow"><stop stop-color="#ffe393" stop-opacity=".9"/><stop offset="1" stop-color="#ffe6a4" stop-opacity="0"/></radialGradient>
      <linearGradient id="water" x2="0" y2="1"><stop stop-color="#ffe0a8"/><stop offset="1" stop-color="#76b4bd"/></linearGradient>
      <filter id="grain"><feTurbulence baseFrequency=".69" numOctaves="3" stitchTiles="stitch"/></filter>
    </defs>
    <rect width="860" height="340" fill="url(#sky)"/>
    <circle cx="573" cy="104" r="155" fill="url(#glow)" opacity="${night ? .22 : .97}"/>
    <circle cx="573" cy="104" r="${night?28:43}" fill="#fffbda"/>
    ${night ? series(40,i=>`<circle cx="${419+i*67%440}" cy="${i*37%117}" r="${i%3*.5+.4}" fill="white" opacity=".72"/>`) : ''}
    <g fill="white" opacity="${night ? .13 : .56}">
      <path d="M374 86q5-16 35-15 11-22 42-10 42-25 65 11 27 1 37 14Z"/>
      <path d="M692 62q18-7 42-9 11-19 33-17 36-35 66 2 27-6 47 23Z"/>
      <path d="M422 132q12-10 58-10 29-30 64-4 24-5 31 6 27 2 45 8Z"/>
      <path d="M712 154q23-10 65-9 20-24 42-15 22-30 52-12v36Z"/>
    </g>
    <g fill="none" stroke="${night?'#f8f1d1':'#356079'}" stroke-linecap="round" stroke-width="1.9">
      ${[[478,103,1],[504,92,.62],[453,117,.6],[766,84,.86],[795,104,1],[815,88,.62]].map(([x,y,s])=>`<path transform="translate(${x} ${y}) scale(${s})" d="M-9-3Q-4-4 0 1Q2-4 8-5"/>`).join('')}
    </g>
    <path d="M250 236Q329 183 415 192T587 179Q657 161 713 186T884 152V330H250Z" fill="${dry?'#d39866':'#718da1'}" opacity=".25"/>
    <g fill="#698898" opacity=".46">${blocks}</g>
    <path d="M300 247Q438 208 575 241T885 229V287H300Z" fill="${dry?'#b97749':'#558789'}"/>
    ${trees(260,dry?'#926747':'#568983',5)}
    ${landmark}
    ${trees(278,dry?'#8c5938':'#2c6865',7)}
    <path d="M300 265Q467 252 589 268T866 253V340H300Z" fill="${dry?'#9b6741':'#27595b'}"/>
    <path d="M325 281Q470 267 644 277T868 272V341H325Z" fill="${dry?'#e1a165':'url(#water)'}"/>
    <g opacity=".56" fill="#fff2d2">${series(42,i=>`<rect x="${399+i*79%440}" y="${283+i*29%60}" height="1.5" width="${6+i*13%36}" rx="1"/>`)}</g>
    <path d="M345 309Q427 277 510 298L675 340H298M666 340Q760 303 866 294V340Z" fill="${dry?'#96593e':'#286661'}"/>
    <path d="M735 340q69-28 85-29l-26-9 35 4-12-31 22 27 21-30v68Z" fill="#184b51"/>
    ${rain?'<path d="M360 0h500v340H360Z" fill="#4f6f87" opacity=".18"/><g stroke="white" opacity=".51">'+series(100,i=>`<path d="M${400+i*47%476} ${i*29%320}l-4 11"/>`).join('')+'</g>':''}
    ${night?'<rect width="860" height="340" fill="#112953" opacity=".28"/>':''}
    <rect width="860" height="340" fill="url(#wash)"/>
    <rect width="860" height="340" filter="url(#grain)" opacity=".052" style="mix-blend-mode:multiply"/>
  </svg>`;
}
