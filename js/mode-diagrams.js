/**
 * Schémas vectoriels SVG embarqués (0 dépendance, 100 % hors-ligne, nets sur GSM)
 * - getModeDiagramSVG(mode) : schéma visuel "quoi toucher / quoi éviter" dans l'onglet Mode & le Guide
 * - getSetupDiagramSVG(type) : schémas des 3 installations (Home-Trainer, Mur Multi-GSM, Solo)
 */

/**
 * @param {string} body
 * @param {string} [w]
 * @param {string} [h]
 */
function svgWrap(body, w = '320', h = '106') {
  return `<svg viewBox="0 0 ${w} ${h}" class="mode-svg" role="img" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="1" y="1" width="${Number(w) - 2}" height="${Number(h) - 2}" rx="12" fill="#0B0F17" stroke="#2C3A52" stroke-width="1.5"/>
    ${body}
  </svg>`;
}

/**
 * Mini pad de téléphone
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {string} fill
 * @param {string} text
 * @param {string} [textColor]
 * @param {string} [stroke]
 */
function pad(x, y, w, h, fill, text, textColor = '#041D0E', stroke = '') {
  const st = stroke ? `stroke="${stroke}" stroke-width="2"` : '';
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="${fill}" ${st}/>`
    + (text ? `<text x="${x + w / 2}" y="${y + h / 2 + 4}" text-anchor="middle" fill="${textColor}" font-size="11" font-weight="800" font-family="system-ui,sans-serif">${text}</text>` : '');
}

/**
 * Légende bas de schéma
 * @param {string} left
 * @param {string} right
 */
function legend(left, right) {
  return `<text x="14" y="96" fill="#00E676" font-size="9.5" font-weight="700" font-family="system-ui,sans-serif">${left}</text>
          <text x="306" y="96" text-anchor="end" fill="#94A3B8" font-size="9.5" font-weight="600" font-family="system-ui,sans-serif">${right}</text>`;
}

/** @param {string} mode */
export function getModeDiagramSVG(mode) {
  switch (mode) {
    case 'warmup':
      return svgWrap(`
        ${pad(16, 16, 86, 56, '#151C28', '', '#FFF', '#2C3A52')}
        ${pad(24, 24, 32, 40, '#00E676', 'GO')}
        ${pad(62, 24, 32, 40, '#1F293B', '2', '#64748B')}
        <text x="59" y="13" text-anchor="middle" fill="#94A3B8" font-size="8.5" font-weight="700">1re moitié</text>
        <text x="122" y="49" text-anchor="middle" fill="#00B0FF" font-size="16" font-weight="900">→</text>
        ${pad(142, 16, 162, 56, '#151C28', '', '#FFF', '#2C3A52')}
        ${pad(150, 24, 68, 40, '#00E676', 'VERT ✓')}
        ${pad(226, 24, 68, 40, '#FF1744', 'ROUGE ✕', '#FFF')}
        <text x="223" y="13" text-anchor="middle" fill="#94A3B8" font-size="8.5" font-weight="700">2e moitié (doux)</text>
        ${legend('✓ Réveil visuel sans fatigue', '30–60 min avant course')}
      `);

    case 'batak':
      return svgWrap(`
        ${pad(16, 14, 84, 60, '#151C28', '', '#FFF', '#2C3A52')}
        ${pad(23, 21, 32, 21, '#00E676', 'GO')}
        ${pad(61, 21, 32, 21, '#1F293B', '2', '#64748B')}
        ${pad(23, 47, 32, 21, '#1F293B', '3', '#64748B')}
        ${pad(61, 47, 32, 21, '#1F293B', '4', '#64748B')}
        <text x="118" y="49" text-anchor="middle" fill="#FFD600" font-size="13" font-weight="900">⚡0ms</text>
        ${pad(138, 14, 72, 60, '#00E676', '1× TAP')}
        ${pad(222, 14, 82, 60, '#00B0FF', '2× TAP (N3)', '#021826')}
        ${legend('✓ Vitesse brute (Turbo 0 ms)', 'Debout · 3 GSM idéal')}
      `);

    case 'batak_flow':
      return svgWrap(`
        ${pad(16, 14, 134, 60, '#151C28', '', '#FFF', '#2C3A52')}
        ${pad(23, 21, 36, 21, '#00E676', '1re ✓')}
        ${pad(65, 21, 36, 21, '#1F293B', '·', '#64748B')}
        ${pad(107, 21, 36, 21, '#FF1744', '✕', '#FFF')}
        ${pad(23, 47, 36, 21, '#1F293B', '·', '#64748B')}
        ${pad(65, 47, 36, 21, '#00E676', '2e 👀')}
        ${pad(107, 47, 36, 21, '#1F293B', '·', '#64748B')}
        <path d="M59 31 Q74 36 80 47" fill="none" stroke="#FFD600" stroke-width="2" stroke-dasharray="3,2"/>
        <text x="234" y="34" text-anchor="middle" fill="#F8FAFC" font-size="10.5" font-weight="800">2 VERTES EN CONTINU</text>
        <text x="234" y="50" text-anchor="middle" fill="#94A3B8" font-size="9">Repère la 2e avant de finir la 1re</text>
        <text x="234" y="65" text-anchor="middle" fill="#FF1744" font-size="9" font-weight="700">N2/N3 : évite le piège Rouge</text>
        ${legend('✓ Anticipation max (0 ms)', 'Min. 3 cases ou 3 GSM')}
      `);

    case 'gonogo':
      return svgWrap(`
        ${pad(20, 14, 82, 58, '#00E676', 'GO ✓')}
        ${pad(119, 14, 82, 58, '#FF1744', 'STOP ✕', '#FFF')}
        ${pad(218, 14, 82, 58, '#7F1D1D', 'CHUTE !', '#FFD600', '#FF1744')}
        ${legend('✓ Touche VERT · Bloque ROUGE', 'Top juste après le vélo')}
      `);

    case 'peripheral':
      return svgWrap(`
        ${pad(16, 16, 76, 56, '#00E676', '1·VERT')}
        <circle cx="160" cy="44" r="16" fill="#151C28" stroke="#FFD600" stroke-width="2"/>
        <text x="160" y="49" text-anchor="middle" fill="#FFD600" font-size="16" font-weight="900">+</text>
        <line x1="100" y1="44" x2="136" y2="44" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="3,2"/>
        <line x1="184" y1="44" x2="220" y2="44" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="3,2"/>
        ${pad(228, 16, 76, 56, '#00B0FF', '2·BLEU', '#021826')}
        <text x="160" y="75" text-anchor="middle" fill="#FFD600" font-size="8.5" font-weight="700">FIXE LE CENTRE</text>
        ${legend('✓ 2 cibles ensemble (N3 : Vert puis Bleu)', '3 GSM écartés ou Point +')}
      `);

    case 'breach':
      return svgWrap(`
        ${pad(18, 14, 126, 60, '#151C28', '', '#FFF', '#2C3A52')}
        ${pad(25, 20, 34, 21, '#FF1744', '✕', '#FFF')}
        ${pad(64, 20, 34, 21, '#00E676', 'GO')}
        ${pad(103, 20, 34, 21, '#FF1744', '✕', '#FFF')}
        ${pad(25, 47, 34, 21, '#FF1744', '✕', '#FFF')}
        ${pad(64, 47, 34, 21, '#FF1744', '✕', '#FFF')}
        ${pad(103, 47, 34, 21, '#FFD600', '!', '#1A1400')}
        <text x="230" y="31" text-anchor="middle" fill="#00E676" font-size="10.5" font-weight="800">VERT = BRÈCHE → FONCE</text>
        <text x="230" y="48" text-anchor="middle" fill="#FFD600" font-size="9.5" font-weight="700">JAUNE = FAUSSE BRÈCHE ✕</text>
        <text x="230" y="64" text-anchor="middle" fill="#94A3B8" font-size="9">Tout rouge = attends l’ouverture</text>
        ${legend('✓ Fenêtre 300–900 ms', 'Sprint & placement')}
      `);

    case 'bet':
      return svgWrap(`
        ${pad(18, 16, 62, 54, '#151C28', '2–6 s...', '#94A3B8', '#2C3A52')}
        <text x="95" y="48" text-anchor="middle" fill="#00B0FF" font-size="14" font-weight="900">→</text>
        ${pad(110, 16, 64, 54, '#00E676', 'GO !')}
        <text x="189" y="48" text-anchor="middle" fill="#00B0FF" font-size="14" font-weight="900">→</text>
        ${pad(204, 16, 98, 54, '#FF1744', 'STOP (ou GO)', '#FFF')}
        ${legend('✓ Vigilance longue 15–30 min', '🚲 1 GSM sur HT Zone 2')}
      `);

    case 'radiods':
      return svgWrap(`
        ${pad(16, 12, 288, 22, '#1E293B', '📻 DS : « INVERSION ! ROUGE = GO · PAUSE 2.2s »', '#FFD600', '#FFD600')}
        ${pad(18, 42, 84, 34, '#FF1744', 'ROUGE ✓', '#FFF')}
        ${pad(112, 42, 84, 34, '#00E676', 'VERT ✕')}
        ${pad(206, 42, 96, 34, '#3F1D2B', '⛔ GAUCHE', '#FF9100', '#FF1744')}
        ${legend('✓ Écoute l’ordre puis adapte', 'Son ON · HT Z2 ou Rapide')}
      `);

    case 'switch':
      return svgWrap(`
        ${pad(16, 12, 288, 22, '#1E293B', '🔄 BASCULE TOUTES LES 12–22 s (PAUSE 1.1 s)', '#FFD600', '#FFD600')}
        ${pad(34, 42, 100, 34, '#00E676', 'VERT = GO')}
        <text x="160" y="64" text-anchor="middle" fill="#FFD600" font-size="16" font-weight="900">⇄</text>
        ${pad(186, 42, 100, 34, '#00B0FF', 'BLEU = GO', '#021826')}
        ${legend('✓ Change de cible au signal', 'Flexibilité · Frais')}
      `);

    case 'stroop':
      return svgWrap(`
        ${pad(20, 14, 124, 58, '#00E676', 'STOP')}
        <text x="160" y="48" text-anchor="middle" fill="#94A3B8" font-size="11" font-weight="800">VS</text>
        ${pad(176, 14, 124, 58, '#FF1744', 'GO', '#FFF')}
        <text x="82" y="25" text-anchor="middle" fill="#041D0E" font-size="8.5" font-weight="800">Règle COULEUR : ✓</text>
        <text x="238" y="25" text-anchor="middle" fill="#FFE4E6" font-size="8.5" font-weight="800">Règle MOT : ✓</text>
        ${legend('✓ Lis la bannière (Couleur vs Mot)', '1 GSM 4–6c · Frais')}
      `);

    case 'mirror':
      return svgWrap(`
        ${pad(20, 16, 76, 56, '#151C28', '← NON', '#64748B', '#2C3A52')}
        ${pad(122, 16, 76, 56, '#00B0FF', '→', '#021826')}
        ${pad(224, 16, 76, 56, '#00E676', 'TOUCHE ✓')}
        <path d="M198 44 L220 44" stroke="#FFD600" stroke-width="2.5"/>
        ${legend('✓ Bleu=voisin · Jaune=opposé · Rouge=stop', 'Vraie 2D (← → ↑ ↓)')}
      `);

    case 'simon':
      return svgWrap(`
        ${pad(20, 16, 56, 56, '#00B0FF', '1', '#021826')}
        <text x="89" y="48" text-anchor="middle" fill="#94A3B8" font-size="13" font-weight="800">→</text>
        ${pad(102, 16, 56, 56, '#00B0FF', '2', '#021826')}
        <text x="171" y="48" text-anchor="middle" fill="#94A3B8" font-size="13" font-weight="800">→</text>
        ${pad(184, 16, 56, 56, '#00B0FF', '3', '#021826')}
        ${pad(252, 16, 52, 56, '#122036', 'À TOI', '#00E676', '#00B0FF')}
        ${legend('✓ Observe puis répète (N3 : à l’envers)', 'Jour récup / calme')}
      `);

    case 'duel':
      return svgWrap(`
        ${pad(18, 16, 86, 56, '#00E676', 'J1 (+1)')}
        ${pad(117, 16, 86, 56, '#FF1744', '✕ J1 (-1)', '#FFF')}
        ${pad(216, 16, 86, 56, '#00B0FF', 'J2 (+1)', '#021826')}
        ${legend('✓ J1 = Vert · J2 = Bleu · Premier marque', 'Stage / Coéquipier')}
      `);

    case 'sequence':
      return svgWrap(`
        ${pad(18, 14, 140, 60, '#151C28', '', '#FFF', '#2C3A52')}
        ${pad(24, 20, 38, 21, '#00B0FF', '1', '#021826')}
        ${pad(69, 20, 38, 21, '#1F293B', '', '#64748B')}
        ${pad(114, 20, 38, 21, '#00E676', '3')}
        ${pad(24, 47, 38, 21, '#1F293B', '', '#64748B')}
        ${pad(69, 47, 38, 21, '#00E676', '2')}
        ${pad(114, 47, 38, 21, '#FF1744', '✕', '#FFF')}
        <path d="M48 41 Q60 55 69 57" fill="none" stroke="#FFD600" stroke-width="2" stroke-dasharray="3,2"/>
        <path d="M107 52 Q122 48 128 41" fill="none" stroke="#FFD600" stroke-width="2" stroke-dasharray="3,2"/>
        <text x="236" y="34" text-anchor="middle" fill="#F8FAFC" font-size="10.5" font-weight="800">ORDRE 1 → 2 → 3</text>
        <text x="236" y="50" text-anchor="middle" fill="#94A3B8" font-size="9">Scan panoramique rapide</text>
        <text x="236" y="65" text-anchor="middle" fill="#00B0FF" font-size="9" font-weight="700">N3 : 1 → 4 + chrono court</text>
        ${legend('✓ Lecture de finale & sprint', 'Min. 3 cases ou 3 GSM')}
      `);

    case 'nback':
      return svgWrap(`
        ${pad(18, 16, 62, 54, '#00E676', '●')}
        <text x="92" y="47" text-anchor="middle" fill="#94A3B8" font-size="13" font-weight="800">→</text>
        ${pad(104, 16, 62, 54, '#00B0FF', '▲', '#021826')}
        <text x="178" y="47" text-anchor="middle" fill="#94A3B8" font-size="13" font-weight="800">→</text>
        ${pad(190, 16, 112, 54, '#00B0FF', '▲ MATCH ✓', '#021826', '#FFD600')}
        ${legend('✓ Touche si = précédent (N3 : 2 tours)', '🚲 Protocole BET · 1 GSM')}
      `);

    default:
      return '';
  }
}

/**
 * Schémas d'installation pour le Guide (Home-Trainer, Mur Debout Multi-GSM, Solo)
 * @param {'ht' | 'wall' | 'solo'} type
 */
export function getSetupDiagramSVG(type) {
  if (type === 'ht') {
    return svgWrap(`
      <rect x="20" y="16" width="88" height="66" rx="10" fill="#151C28" stroke="#00E676" stroke-width="2"/>
      ${pad(28, 24, 33, 22, '#00E676', 'GO')}
      ${pad(67, 24, 33, 22, '#1F293B', '2', '#64748B')}
      ${pad(28, 52, 33, 22, '#1F293B', '3', '#64748B')}
      ${pad(67, 52, 33, 22, '#FF1744', '✕', '#FFF')}
      <text x="210" y="30" text-anchor="middle" fill="#00E676" font-size="11.5" font-weight="800">🚲 SETUP HOME-TRAINER Z2</text>
      <text x="210" y="47" text-anchor="middle" fill="#F8FAFC" font-size="9.5">1 GSM centré devant le cintre (1 à 4 cases)</text>
      <text x="210" y="62" text-anchor="middle" fill="#94A3B8" font-size="9">Active 🌙 Luminosité douce + rythme 2–6 s</text>
      <text x="210" y="77" text-anchor="middle" fill="#00B0FF" font-size="9" font-weight="700">Modes : BET Long · N-Back · Radio DS</text>
      ${legend('✓ Tête droite, zéro tension nuque', '15–30 min en Zone 2')}
    `, '320', '108');
  }

  if (type === 'wall') {
    return svgWrap(`
      ${pad(20, 18, 66, 56, '#151C28', '#1 GAUCHE', '#00E676', '#00E676')}
      <text x="102" y="49" text-anchor="middle" fill="#94A3B8" font-size="10">40–60cm</text>
      ${pad(127, 14, 66, 56, '#151C28', '#2 CENTRE', '#00B0FF', '#00B0FF')}
      <text x="209" y="49" text-anchor="middle" fill="#94A3B8" font-size="10">40–60cm</text>
      ${pad(234, 18, 66, 56, '#151C28', '#3 DROITE', '#FFD600', '#FFD600')}
      <text x="160" y="83" text-anchor="middle" fill="#CBD5E1" font-size="9">Hauteur poitrine/yeux · Sangles vélo / Velcro sur coque / Rack</text>
      ${legend('✓ Mode Perf 🚀 + Turbo 0 ms', 'Batak · Flux · Périph. · Miroir')}
    `, '320', '108');
  }

  return svgWrap(`
    <rect x="20" y="14" width="84" height="68" rx="10" fill="#151C28" stroke="#FFD600" stroke-width="2"/>
    ${pad(26, 20, 33, 17, '#1F293B', '1', '#94A3B8')}
    ${pad(65, 20, 33, 17, '#00B0FF', '2', '#021826')}
    ${pad(26, 41, 33, 17, '#00E676', '3')}
    ${pad(65, 41, 33, 17, '#1F293B', '4', '#94A3B8')}
    ${pad(26, 62, 33, 17, '#FF1744', '✕', '#FFF')}
    ${pad(65, 62, 33, 17, '#1F293B', '6', '#94A3B8')}
    <circle cx="62" cy="49" r="7" fill="#0B0F17" stroke="#FFD600" stroke-width="1.5"/>
    <text x="62" y="52.5" text-anchor="middle" fill="#FFD600" font-size="10" font-weight="900">+</text>
    <text x="210" y="30" text-anchor="middle" fill="#FFD600" font-size="11.5" font-weight="800">🎯 SOLO 1 GSM (6 CASES)</text>
    <text x="210" y="47" text-anchor="middle" fill="#F8FAFC" font-size="9.5">100 % hors-ligne, prêt en 3 secondes</text>
    <text x="210" y="62" text-anchor="middle" fill="#94A3B8" font-size="9">Point central + idéal pour travailler le regard</text>
    <text x="210" y="77" text-anchor="middle" fill="#00E676" font-size="9" font-weight="700">Échauffement · Stroop · Brèche · Balayage</text>
    ${legend('✓ Parfait avant course / déplacement', 'Benchmark 3 min')}
  `, '320', '108');
}