const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '—';
const signed = value => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${fmt(value, 1)}` : '—';
const compact = value => Number.isFinite(value) ? Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value) : '—';
const percent = value => Number.isFinite(value) ? `${fmt(value * 100, 1)}%` : '—';
const ci = job => job?.ci?.length === 2 ? `${signed(job.ci[0])} … ${signed(job.ci[1])}` : 'Pending';
const intervalLabel = job => job?.alpha ? `${fmt((1 - job.alpha) * 100, 1)}% interval` : 'Recorded interval';
const duration = ms => !Number.isFinite(ms) ? '—' : ms < 60000 ? `${Math.floor(ms / 1000)}s` : ms < 3600000 ? `${Math.floor(ms / 60000)}m` : `${fmt(ms / 3600000, 1)}h`;
const date = value => value ? new Date(value).toLocaleString() : '—';
const time = value => value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
let snapshot = null;
let mode = ['localhost', '127.0.0.1'].includes(location.hostname) ? 'local' : 'recorded';
let offlineDetails = {};
const viewedDetails = {};
let selectedCandidate = null;
let selectedRun = null;
let detailRequest = 0;
let page = 0;
let busy = false;
let currentView = 'overview';
let renderSignature = '';

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  setTimeout(() => { $('#toast').hidden = true; }, 5000);
}

function genomes() { return snapshot?.campaign.generations.flatMap(generation => generation.genomes) ?? []; }
function jobsFor(id) { return snapshot.campaign.jobs.filter(job => job.genomeId === id); }
function screenFor(id) { return jobsFor(id).find(job => job.phase === 'screen'); }
function guardrails(job, phase = job?.phase) {
  if (!job) return false;
  const gate = phase === 'validate' ? snapshot.campaign.config.validationGate : { maxP10Loss: 150, maxBelow6000Increase: 1.5 };
  return job.p10Loss <= gate.maxP10Loss && job.below6000Increase <= gate.maxBelow6000Increase;
}
function gatePass(job) {
  if (!job?.complete || !guardrails(job)) return false;
  if (job.phase === 'screen') return job.mean > 0;
  const gate = job.phase === 'validate' ? snapshot.campaign.config.validationGate : snapshot.campaign.config.confirmationGate;
  return job.mean >= gate.minGain && job.ci?.[0] > 0;
}
function candidateStatus(id) {
  if (snapshot.campaign.champion?.genomeId === id) return { label: 'Confirmed', className: '', key: 'confirmed' };
  const jobs = jobsFor(id);
  const validation = jobs.find(job => job.phase === 'validate');
  if (validation) return gatePass(validation) ? { label: 'Validated', className: '', key: 'validated' } : { label: 'Validation failed', className: 'negative', key: 'failed' };
  const screen = jobs.find(job => job.phase === 'screen');
  if (!screen) return { label: 'Awaiting result', className: 'neutral', key: 'pending' };
  if (!guardrails(screen)) return { label: 'Guardrail failed', className: 'negative', key: 'failed' };
  return gatePass(screen) ? { label: 'Positive screen', className: 'amber', key: 'positive' } : { label: screen.ci?.[1] < 0 ? 'Negative screen' : 'Inconclusive', className: 'neutral', key: 'screened' };
}
const badge = status => `<span class="badge ${status.className}">${escape(status.label)}</span>`;
const selectButton = genome => `<button class="candidate-button" data-candidate="${escape(genome.id)}">${escape(genome.id)}<small>${escape(genome.switch)} · ${escape(genome.model)}</small></button>`;

function metric(label, value, unit, foot, icon) {
  return `<article class="metric"><div class="metric-label">${label}<span>${icon}</span></div><div class="number">${value}<small>${unit}</small></div><div class="metric-foot">${foot}</div></article>`;
}

function renderMetrics() {
  const state = snapshot.campaign;
  const screens = state.jobs.filter(job => job.phase === 'screen');
  const inFlightPairs = snapshot.runs.filter(run => !run.complete).reduce((sum, run) => sum + run.completedPairs, 0);
  $('#metrics').innerHTML = metric('Generation', fmt(state.generations.length), `/ ${fmt(state.config.maxGenerations)}`, `${genomes().length} candidates generated`, '⌘') +
    metric('Experiments screened', fmt(screens.length), 'complete', `${state.jobs.filter(job => job.phase === 'validate').length} validation · ${state.jobs.filter(job => job.phase === 'confirm').length} confirmation`, '◈') +
    metric('Simulated games', fmt(state.spent.games + inFlightPairs * 2), '', `${compact(state.spent.nodes)} nodes in completed jobs`, '↗') +
    metric('Best screening gain', signed(state.progress?.bestScreenMean), 'pts / game', state.champion ? 'Independent confirmation passed' : 'Independent confirmation required', '✧');
  $('#nav-count').textContent = fmt(genomes().length);
}

function renderTrend() {
  const rows = snapshot.campaign.generations.filter(generation => generation.ranking?.length).map(generation => ({
    generation: generation.index, job: screenFor(generation.winnerId), mean: generation.ranking[0].mean,
    id: generation.winnerId,
  }));
  if (!rows.length) { $('#evolution-chart').innerHTML = '<div class="empty">The first generation’s results will appear here.</div>'; return; }
  const width = 720, height = 250, left = 58, right = 30, top = 24, bottom = 35;
  const low = Math.min(-50, ...rows.map(row => row.mean)) * 1.15;
  const high = Math.max(100, ...rows.map(row => row.mean)) * 1.3;
  const x = index => left + index / Math.max(1, rows.length - 1) * (width - left - right);
  const y = value => top + (high - value) / (high - low) * (height - top - bottom);
  const ticks = Array.from({ length: 5 }, (_, index) => high - index * (high - low) / 4);
  let best = -Infinity;
  const bestRows = rows.map(row => { best = Math.max(best, row.mean); return best; });
  const path = values => values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const labelEvery = Math.max(1, Math.ceil(rows.length / 10));
  $('#evolution-chart').innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Screening mean gain by generation. Zero marks the baseline score.">
    ${ticks.map(value => `<line x1="${left}" y1="${y(value)}" x2="${width - right}" y2="${y(value)}" stroke="#2a323b" stroke-dasharray="3 5"/><text x="${left - 10}" y="${y(value) + 4}" text-anchor="end">${fmt(value)}</text>`).join('')}
    <line x1="${left}" y1="${y(0)}" x2="${width - right}" y2="${y(0)}" stroke="#6b7986" stroke-dasharray="4 4"/>
    <path d="${path(bestRows)}" fill="none" stroke="#bba7fa" stroke-width="2" stroke-dasharray="5 5"/>
    <path d="${path(rows.map(row => row.mean))}" fill="none" stroke="#83e9c2" stroke-width="2.2"/>
    ${rows.map((row, index) => `<circle data-candidate="${escape(row.id)}" cx="${x(index)}" cy="${y(row.mean)}" r="4" fill="#171c23" stroke="#83e9c2" stroke-width="2"><title>Generation ${row.generation}: ${signed(row.mean)} points. ${escape(row.id)}</title></circle>${index % labelEvery === 0 || index === rows.length - 1 ? `<text x="${x(index)}" y="${height - 10}" text-anchor="middle">G${row.generation}</text>` : ''}`).join('')}
  </svg>`;
}

function renderCurrent() {
  const state = snapshot.campaign;
  const active = snapshot.runs.filter(run => !run.complete).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  $('#phase-tag').textContent = state.status === 'running' ? state.phase.toUpperCase() : state.status.toUpperCase();
  if (!active) {
    const generation = state.generations.at(-1);
    const pending = generation?.genomes.find(genome => !screenFor(genome.id));
    $('#current-work').innerHTML = `<div class="current-body"><div><div class="eyebrow">GENERATION ${state.generations.length}</div><h3 class="current-id">${escape(pending?.id ?? (state.status === 'running' ? 'Preparing the next experiment' : 'Campaign at rest'))}</h3><p class="current-meta">${escape(state.stopReason ?? `Campaign ${state.status} · ${state.phase}`)}</p></div><div><div class="pair-progress"><span>Checkpoint observation</span><span>Connected</span></div><div class="bar"><span style="width:100%"></span></div></div><div class="current-note">${escape(snapshot.source.cadence)}<br>Last campaign write ${escape(time(snapshot.source.updatedAt))}.</div></div>`;
    return;
  }
  const progress = Math.min(100, active.completedPairs / Math.max(1, active.pairs) * 100);
  $('#current-work').innerHTML = `<div class="current-body"><div><div class="eyebrow">${escape(active.phase)} · GENERATION ${active.generation ?? '—'}</div><h3 class="current-id">${escape(active.genomeId)}</h3><p class="current-meta">${escape(active.role)} · ${active.shards.length} shard checkpoints</p></div><div><div class="pair-progress"><span>Completed deck pairs</span><strong>${active.completedPairs} / ${active.pairs}</strong></div><div class="bar"><span style="width:${progress}%"></span></div><div class="worker-list">${active.shards.map(shard => `<div class="worker"><i class="worker-dot"></i>Shard ${shard.index + 1}<strong>${shard.completed} / ${shard.expected} pairs</strong></div>`).join('')}</div></div><div class="current-note">${active.locked ? 'Confirmation outcomes stay hidden until the fixed run completes.' : 'Partial results describe completed pairs. Statistical decisions use the finished experiment.'}</div></div>`;
}

function stageStatus(job, phase) {
  if (!job) return { className: 'locked', text: phase === 'confirm' ? 'Awaiting validation' : 'Awaiting screen' };
  return { className: gatePass(job) ? 'pass' : 'fail', text: `${signed(job.mean)} pts · ${gatePass(job) ? 'passed' : 'failed'}` };
}
function renderContender() {
  const state = snapshot.campaign;
  $('#champion-count').textContent = state.champion ? '1 confirmed' : '0 confirmed';
  const id = state.champion?.genomeId ?? state.progress?.bestGenomeId;
  if (!id) { $('#contender').innerHTML = '<div class="empty">The strongest screening candidate will appear here as results arrive.</div>'; return; }
  const genome = genomes().find(row => row.id === id);
  const jobs = jobsFor(id);
  const screen = jobs.find(job => job.phase === 'screen');
  const validation = jobs.find(job => job.phase === 'validate');
  const stages = ['screen', 'validate', 'confirm'].map(phase => {
    const status = stageStatus(jobs.find(job => job.phase === phase), phase);
    return `<div class="stage ${status.className}"><span>${phase === 'validate' ? 'VALIDATION' : phase === 'confirm' ? 'CONFIRMATION' : 'SCREENING'}</span><strong>${status.text}</strong></div>`;
  }).join('');
  $('#contender').innerHTML = `<div class="contender-body"><div class="contender-title"><h3>${escape(id)}</h3><div class="contender-gain">${signed(screen?.mean)}<small> pts</small></div></div><div class="muted">${escape(genome?.switch ?? 'Candidate')} · ${fmt(screen?.completedPairs)} paired decks · ${screen ? escape(intervalLabel(screen)) : 'Interval'} ${escape(ci(screen))}</div><div class="pipeline">${stages}</div><div class="muted">${validation && !gatePass(validation) ? 'The screening lead failed independent validation. Search continues.' : state.champion ? 'This candidate passed independent confirmation.' : 'A positive screening result needs independent validation and confirmation.'}</div><button class="text-button" style="margin-top:16px" data-candidate="${escape(id)}">Inspect contender evidence ↗</button></div>`;
}

function renderResources() {
  const state = snapshot.campaign, budget = state.config.budget, heartbeat = snapshot.heartbeat;
  const elapsed = mode === 'local' && state.status === 'running' ? Date.now() - Date.parse(state.createdAt) : heartbeat?.wallClockMs;
  const resources = [
    ['Simulated games', state.spent.games, budget.maxGames, value => fmt(value)],
    ['Search nodes', state.spent.nodes, budget.maxSearchNodes, compact],
    ['Wall time', elapsed, budget.maxWallClockMs, duration],
    ['Storage', heartbeat?.storageBytes, budget.maxStoredBytes, value => Number.isFinite(value) ? `${fmt(value / 1048576, 1)} MB` : '—'],
  ];
  $('#resources').innerHTML = `<div class="resource-body">${resources.map(([label, value, limit, format]) => `<div><div class="resource-label"><span>${label}</span><strong>${format(value)} / ${limit ? format(limit) : 'Unspecified'}</strong></div><div class="bar"><span style="width:${Math.max(0, Math.min(100, (value ?? 0) / (limit || 1) * 100))}%"></span></div></div>`).join('')}<div class="resource-foot"><span>Process memory</span><span>${heartbeat?.process?.rssBytes ? fmt(heartbeat.process.rssBytes / 1048576, 1) + ' MB at heartbeat' : 'Not recorded'}</span></div></div>`;
}

function intervalMini(job) {
  if (!job?.ci) return '';
  const scale = Math.max(100, Math.abs(job.ci[0]), Math.abs(job.ci[1]));
  const x = value => 37 + value / scale * 31;
  return `<svg class="mini-interval" viewBox="0 0 75 16" aria-hidden="true"><line x1="37" y1="1" x2="37" y2="15" stroke="#536170"/><line x1="${x(job.ci[0])}" y1="8" x2="${x(job.ci[1])}" y2="8" stroke="${job.mean > 0 ? '#83e9c2' : '#a6b2c0'}" stroke-width="2"/><circle cx="${x(job.mean)}" cy="8" r="3" fill="${job.mean > 0 ? '#83e9c2' : '#a6b2c0'}"/></svg>`;
}
function candidateTable(rows) {
  if (!rows.length) return '<div class="empty">No candidates match this view.</div>';
  return `<table><thead><tr><th>Candidate / strategy</th><th>Family</th><th>Gen.</th><th>Screen gain</th><th>Uncertainty</th><th>Pairs</th><th>Evidence stage</th></tr></thead><tbody>${rows.map(genome => {
    const job = screenFor(genome.id);
    return `<tr><td>${selectButton(genome)}</td><td><span class="family-pill">${escape(genome.family)}</span></td><td>${genome.generation}</td><td class="${job?.mean > 0 ? 'positive' : ''}">${signed(job?.mean)}</td><td class="ci">${escape(ci(job))}${intervalMini(job)}</td><td>${job ? `${job.completedPairs}/${job.pairs}` : '—'}</td><td>${badge(candidateStatus(genome.id))}</td></tr>`;
  }).join('')}</tbody></table>`;
}
function renderCandidates() {
  $('#latest-table').innerHTML = candidateTable([...genomes()].reverse().slice(0, 5));
  const query = $('#candidate-search').value.toLowerCase();
  const filter = $('#candidate-filter').value;
  const sort = $('#candidate-sort').value;
  let rows = genomes().filter(genome => `${genome.id} ${genome.family} ${genome.switch}`.toLowerCase().includes(query));
  if (filter !== 'all') rows = rows.filter(genome => {
    if (filter === 'validated') return jobsFor(genome.id).some(job => job.phase === 'validate');
    if (filter === 'positive') return screenFor(genome.id)?.mean > 0;
    return candidateStatus(genome.id).key === filter;
  });
  rows.sort(sort === 'score' ? (a, b) => (screenFor(b.id)?.mean ?? -Infinity) - (screenFor(a.id)?.mean ?? -Infinity) : sort === 'name' ? (a, b) => a.id.localeCompare(b.id) : (a, b) => b.generation - a.generation || b.id.localeCompare(a.id));
  const pages = Math.max(1, Math.ceil(rows.length / 30));
  page = Math.min(page, pages - 1);
  $('#candidate-table').innerHTML = candidateTable(rows.slice(page * 30, (page + 1) * 30));
  $('#filtered-count').textContent = `${fmt(rows.length)} candidates`;
  $('#table-pagination').innerHTML = `<button class="button subtle" id="prev-page" ${page === 0 ? 'disabled' : ''}>← Previous</button><span>${page + 1} / ${pages}</span><button class="button subtle" id="next-page" ${page === pages - 1 ? 'disabled' : ''}>Next →</button>`;
}

function renderGenerations() {
  $('#generation-list').innerHTML = [...snapshot.campaign.generations].reverse().map(generation => `<article class="generation"><div class="generation-index"><small>GENERATION</small>${generation.index}</div><div><h3>${generation.winnerId ? `Selected parent · ${escape(generation.winnerId)}` : 'Experiments in progress'}</h3><p class="muted" style="margin-top:8px">${escape(generation.derivation?.reason ?? 'Initial population seeded from the discovery diagnosis.')}</p><div class="generation-cards">${generation.genomes.map(genome => `<div class="genome-card">${selectButton(genome)}<p class="muted">Parent ${escape(genome.parentId ?? 'baseline-B')}</p><div style="margin-top:9px">${signed(screenFor(genome.id)?.mean)} pts · ${escape(genome.method)}</div></div>`).join('')}</div></div></article>`).join('');
}
function eventRows(events) {
  return events.length ? events.map(event => `<div class="event-row ${/warning|fail|exhausted/i.test(event.message) ? 'warning' : ''}"><time title="${escape(date(event.at))}">${escape(time(event.at))}</time><i class="event-mark"></i><p>${escape(event.message)}</p></div>`).join('') : '<div class="empty">No events recorded yet.</div>';
}
function renderEvents() {
  const events = [...snapshot.campaign.events].reverse();
  $('#latest-events').innerHTML = eventRows(events.slice(0, 4));
  const query = $('#event-search').value.toLowerCase();
  $('#all-events').innerHTML = eventRows(events.filter(event => event.message.toLowerCase().includes(query)).slice(0, 300));
}

function render() {
  const state = snapshot.campaign;
  $('#loading').hidden = true;
  $('#content').hidden = false;
  $('#source-label').textContent = mode === 'local' ? 'Local campaign connected' : mode === 'imported' ? 'Imported snapshot' : 'Recorded campaign';
  $('#campaign-name').textContent = state.id;
  const status = $('#connection-status');
  status.className = `status-chip ${mode !== 'local' ? 'recorded' : snapshot.source.freshness === 'quiet' ? 'recorded' : ''}`;
  status.textContent = mode !== 'local' ? 'Recorded snapshot' : snapshot.source.freshness === 'quiet' ? 'No recent checkpoint' : `Local · ${state.status}`;
  $('#updated-label').textContent = `Last write ${time(snapshot.source.updatedAt)}`;
  const notices = [];
  if (mode !== 'local') notices.push(`Saved verification campaign · captured ${date(state.updatedAt)}. Open Connection details to watch your Mac’s live campaign.`);
  if (snapshot.source.freshness === 'quiet' && mode === 'local') notices.push('The campaign says running, but no checkpoint has changed for over two minutes. A long job or a stalled runner can cause this.');
  if (state.progress?.warning) notices.push(state.progress.warning);
  if (snapshot.warnings.length) notices.push(...snapshot.warnings.slice(0, 3));
  $('#notice').hidden = notices.length === 0;
  $('#notice').textContent = notices.join(' ');
  $('#footer-identity').textContent = `${state.identity.rulesVersion} · policy ${state.identity.sourceHash.slice(0, 12)} · local timezone`;
  renderMetrics(); renderTrend(); renderCurrent(); renderContender(); renderResources(); renderCandidates(); renderGenerations(); renderEvents();
}

async function refresh() {
  if (busy || mode === 'imported') return;
  busy = true;
  try {
    const response = await fetch(mode === 'local' ? '/api/snapshot' : './snapshot.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Campaign request failed (${response.status})`);
    const data = await response.json();
    const next = data.snapshot ?? data;
    if (next.schema !== '52-observatory-v1' || !next.campaign?.generations) throw new Error('Unsupported dashboard data.');
    snapshot = next;
    offlineDetails = data.details ?? offlineDetails;
    render();
    if (selectedCandidate && $('#candidate-dialog').open) {
      const run = snapshot.runs.find(row => row.id === selectedRun);
      const signature = `${selectedRun}:${run?.updatedAt}:${run?.complete}`;
      if (signature !== renderSignature) await showCandidate(selectedCandidate, selectedRun);
    }
  } catch (error) {
    $('#connection-status').textContent = 'Connection interrupted';
    $('#connection-status').className = 'status-chip error';
    $('#notice').hidden = false;
    $('#notice').textContent = `${error.message}. ${snapshot ? 'Showing the last received data. Retrying in 3 seconds.' : 'Check the campaign directory and dashboard server. Retrying in 3 seconds.'}`;
    if (!snapshot) $('#loading').textContent = 'Waiting for the campaign connection…';
  } finally { busy = false; }
}

function switchView(view) {
  if (!['overview', 'candidates', 'generations', 'activity'].includes(view)) view = 'overview';
  currentView = view;
  const copy = { overview: ['Mission control', 'A clear view of every experiment, from first hypothesis to confirmed contender.'], candidates: ['Candidate explorer', 'Inspect every hypothesis, screening result, and independent validation.'], generations: ['Evolution', 'Follow how measured results shape the next generation of strategies.'], activity: ['Activity stream', 'Watch the campaign’s recorded decisions and experiment milestones.'] };
  $('#page-title').innerHTML = `${copy[view][0]}<span class="heading-dot"></span>`;
  $('#page-breadcrumb').textContent = copy[view][0];
  $('#page-description').textContent = copy[view][1];
  document.querySelectorAll('[data-view]').forEach(element => { element.hidden = element.dataset.view !== view; });
  document.querySelectorAll('[data-tab]').forEach(element => element.classList.toggle('active', element.dataset.tab === view));
}

function comparisonRows(detail) {
  const rows = [
    ['Average score', 'mean', value => fmt(value, 1)], ['Median score', 'median', fmt], ['10th percentile', 'p10', value => fmt(value, 1)],
    ['Perfect games', 'perfectRate', percent], ['Games with busts', 'bustRate', percent], ['Completion', 'completionRate', percent],
    ['Holds / game', 'holds', value => fmt(value, 2)], ['Regular 21s / game', 'twentyOnes', value => fmt(value, 2)],
    ['Five-card 21s / game', 'fiveCard21s', value => fmt(value, 2)], ['Five-card clears / game', 'fiveCards', value => fmt(value, 2)],
    ['Search nodes / game', 'nodes', compact], ['Decision p95', 'decisionP95', value => `${fmt(value, 1)} ms`],
    ['Decision p99', 'decisionP99', value => `${fmt(value, 1)} ms`],
  ];
  return rows.map(([label, key, format]) => `<tr><td>${label}</td><td>${format(detail.base[key])}</td><td>${format(detail.candidate[key])}</td></tr>`).join('');
}

function deltaChart(detail) {
  if (!detail.pairs.length) return '<div class="empty">Completed pairs will appear here.</div>';
  const pairs = detail.pairs.slice(-100);
  const max = Math.max(100, ...pairs.map(pair => Math.abs(pair.delta)));
  const barWidth = 330 / pairs.length;
  return `<svg viewBox="0 0 360 160" role="img" aria-label="Candidate minus baseline score for the latest completed deck pairs"><line x1="15" y1="80" x2="350" y2="80" stroke="#536170"/>${pairs.map((pair, index) => {
    const height = Math.max(pair.delta === 0 ? 1 : 2, Math.abs(pair.delta) / max * 60);
    return `<rect x="${15 + index * barWidth}" y="${pair.delta > 0 ? 80 - height : 80}" width="${Math.max(1, barWidth - 2)}" height="${height}" rx="1" fill="${pair.delta > 0 ? '#83e9c2' : pair.delta < 0 ? '#f49b9b' : '#6c7888'}"><title>Deck ${pair.index}: ${signed(pair.delta)} points</title></rect>`;
  }).join('')}<text x="15" y="155" fill="#929da9" font-size="9">Deck ${pairs[0].index}</text><text x="345" y="155" text-anchor="end" fill="#929da9" font-size="9">Deck ${pairs.at(-1).index}</text></svg>`;
}

async function showCandidate(id, runId = null) {
  selectedCandidate = id;
  const request = ++detailRequest;
  const genome = genomes().find(row => row.id === id);
  if (!genome) return;
  const runs = snapshot.runs.filter(run => run.genomeId === id).sort((a, b) => ['screen', 'validate', 'confirm'].indexOf(a.phase) - ['screen', 'validate', 'confirm'].indexOf(b.phase));
  const run = runs.find(row => row.id === runId) ?? runs.at(-1);
  selectedRun = run?.id ?? null;
  $('#detail-name').textContent = id;
  const dialog = $('#candidate-dialog');
  if (!dialog.open) dialog.showModal();
  const header = `<div class="detail-body">${badge(candidateStatus(id))}<p class="detail-hypothesis">${escape(genome.hypothesis)}</p><div class="parameter-list">${Object.entries(genome.params ?? {}).map(([key, value]) => `<span>${escape(key)} = ${escape(value)}</span>`).join('')}<span>${escape(genome.switch)}</span></div><p class="muted">Parent ${escape(genome.parentId)} · ${escape(genome.method)} · Generation ${genome.generation}</p><div class="detail-tabs">${runs.map(row => `<button class="detail-tab ${row.id === run?.id ? 'active' : ''}" data-run="${escape(row.id)}">${escape(row.phase === 'validate' ? 'Validation' : row.phase === 'confirm' ? 'Confirmation' : 'Screening')} · ${row.completedPairs}/${row.pairs}</button>`).join('')}</div>`;
  $('#detail-content').innerHTML = `${header}<div class="empty">${run ? 'Reading completed deck pairs…' : 'This candidate has no checkpoint results yet.'}</div></div>`;
  if (!run) return;
  try {
    let detail = offlineDetails[run.id];
    if (mode === 'local') {
      const response = await fetch(`/api/run?id=${encodeURIComponent(run.id)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Checkpoint detail is temporarily unavailable.');
      detail = await response.json();
    }
    if (request !== detailRequest || !dialog.open) return;
    if (!detail) throw new Error('This snapshot does not include that experiment’s deck records.');
    viewedDetails[run.id] = detail;
    renderSignature = `${run.id}:${run.updatedAt}:${run.complete}`;
    if (detail.locked || detail.invalid) {
      $('#detail-content').innerHTML = `${header}<div class="empty">${detail.locked ? 'Confirmation results are locked until the fixed experiment completes.' : 'A checkpoint conflict was detected. This comparison is unavailable.'}</div></div>`;
      return;
    }
    const job = detail.job;
    const classification = detail.complete ? `${intervalLabel(job)} ${ci(job)}` : 'Partial checkpoint mean · interval available when the experiment completes';
    $('#detail-content').innerHTML = `${header}<div class="detail-summary"><div class="number">${signed(detail.mean)}</div><div><strong style="font-size:12px">points per game against Baseline B</strong><p class="muted">${escape(classification)} · ${detail.completedPairs} paired decks</p></div></div>
      <div class="detail-grid"><section class="panel"><div class="panel-heading"><h3>Performance comparison</h3></div><div class="table-wrap"><table><thead><tr><th>Metric</th><th>Baseline B</th><th>Candidate</th></tr></thead><tbody>${comparisonRows(detail)}</tbody></table></div></section><div><section class="panel"><div class="panel-heading"><h3>Deck-by-deck advantage</h3></div><div class="pair-chart">${deltaChart(detail)}<p class="muted">${detail.wins} wins · ${detail.ties} ties · ${detail.losses} losses</p></div></section><div style="padding:20px 0"><h3>What this candidate tests</h3><p class="detail-hypothesis">${escape(genome.targets)}</p><h3>Failure mode</h3><p class="detail-hypothesis">${escape(genome.failure)}</p>${job ? `<p class="muted">P10 loss ${fmt(job.p10Loss, 1)} pts · Below-6,000 change ${signed(job.below6000Increase)} percentage points · ${guardrails(job) ? 'Guardrails passed' : 'Guardrail threshold exceeded'}</p>` : ''}</div></div></div>
      <p class="table-caption">Completed deck pairs · sorted by deck index · aggregate metrics use all completed pairs</p><div class="detail-table"><table><thead><tr><th>Deck</th><th>Baseline</th><th>Candidate</th><th>Difference</th><th>Busts B / C</th><th>Holds B / C</th><th>5-card 21s B / C</th></tr></thead><tbody>${detail.pairs.slice(-200).map(pair => `<tr><td title="${escape(pair.deckHash)}">#${pair.index}</td><td>${fmt(pair.base.score)}</td><td>${fmt(pair.cand.score)}</td><td class="${pair.delta > 0 ? 'positive' : pair.delta < 0 ? 'negative-text' : ''}">${signed(pair.delta)}</td><td>${pair.base.busts} / ${pair.cand.busts}</td><td>${pair.base.holdsUsed} / ${pair.cand.holdsUsed}</td><td>${pair.base.fiveCard21s} / ${pair.cand.fiveCard21s}</td></tr>`).join('')}</tbody></table></div>${detail.pairs.length > 200 ? '<p class="muted">Showing the latest 200 deck indices.</p>' : ''}<div class="detail-identity">Role ${escape(detail.role)} · Seed ${detail.manifest.seed} · Rules ${escape(detail.manifest.rulesVersion)}<br>Candidate hash ${escape(detail.manifest.candidateHash)}<br>Timing was recorded by the experiment under its worker allocation.</div></div>`;
  } catch (error) {
    if (request === detailRequest) $('#detail-content').innerHTML = `${header}<div class="empty">${escape(error.message)}</div></div>`;
  }
}

document.addEventListener('click', event => {
  const candidate = event.target.closest('[data-candidate]');
  if (candidate) showCandidate(candidate.dataset.candidate);
  const run = event.target.closest('[data-run]');
  if (run) showCandidate(selectedCandidate, run.dataset.run);
  if (event.target.closest('#prev-page')) { page--; renderCandidates(); }
  if (event.target.closest('#next-page')) { page++; renderCandidates(); }
});
document.querySelectorAll('[data-tab]').forEach(link => link.addEventListener('click', () => switchView(link.dataset.tab)));
window.addEventListener('hashchange', () => switchView(location.hash.slice(1)));
$('#view-all').addEventListener('click', () => { location.hash = 'candidates'; switchView('candidates'); window.scrollTo({ top: 0, behavior: 'smooth' }); });
$('#refresh').addEventListener('click', () => mode === 'imported' ? toast('This imported snapshot is fixed. Open a new export to update it.') : refresh());
$('#close-detail').addEventListener('click', () => $('#candidate-dialog').close());
$('#candidate-dialog').addEventListener('close', () => { selectedCandidate = null; selectedRun = null; detailRequest++; });
$('#connection-help').addEventListener('click', () => $('#help-dialog').showModal());
$('#close-help').addEventListener('click', () => $('#help-dialog').close());
for (const selector of ['#candidate-search', '#candidate-filter', '#candidate-sort']) $(selector).addEventListener('input', () => { page = 0; if (snapshot) renderCandidates(); });
$('#event-search').addEventListener('input', () => snapshot && renderEvents());
$('#export').addEventListener('click', () => {
  if (!snapshot) return toast('Waiting for campaign data.');
  const blob = new Blob([JSON.stringify({ snapshot, details: mode === 'local' ? viewedDetails : offlineDetails }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = `${snapshot.campaign.id}-dashboard.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Campaign snapshot exported.');
});
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 30 * 1024 * 1024) throw new Error('Choose a snapshot smaller than 30 MB.');
    const data = JSON.parse(await file.text());
    const next = data.snapshot ?? data;
    if (next.schema !== '52-observatory-v1' || !Array.isArray(next.campaign?.generations) || !Array.isArray(next.runs) || !Array.isArray(next.campaign?.jobs)) throw new Error('Choose an export from this dashboard.');
    mode = 'imported'; snapshot = next; offlineDetails = data.details ?? {};
    $('#help-dialog').close(); render(); toast('Saved campaign opened.');
  } catch (error) { toast(error.message); }
  event.target.value = '';
});
switchView(location.hash.slice(1));
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
