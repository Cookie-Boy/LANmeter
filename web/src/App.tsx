import { useState } from 'react';
import { Indicators, LimitFields, ThresholdSettings, Averages, CsvExport, useMonotonicTick } from './AnalysisPanels.tsx';
import { matchLabels, matchNode, parseLimits } from './analysis.ts';
import type { LimitInputs, Match } from './analysis.ts';
import { Link as RouterLink, Route, Routes, useParams } from 'react-router-dom';
import { Alert, AppBar, Box, Breadcrumbs, Button, Chip, CircularProgress, Container, FormControlLabel, LinearProgress, Link, Paper, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Toolbar, Typography } from '@mui/material';
import type { QueryState } from './polling.ts';
import type { NodeState } from './model.ts';
import { ApiError, getNode, getNodes, loadHistory, getAnalysis } from './api.ts';
import { availableRatio, bytes, dateTime, percent, serverNow, timeZone } from './format.ts';
import { useLiveQuery } from './useLiveQuery.ts';
import { HistoryChart } from './HistoryChart.tsx';

const grid = { display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '1.4fr .8fr 1.1fr 1.3fr' }, gap: 3 };
function Freshness({ node }: { node: NodeState }) {
  const text = { fresh: 'Свежие данные', stale: 'Устаревшие данные', no_data: 'Нет измерений' }[node.freshness];
  return <Chip size="small" label={text} color={node.freshness === 'fresh' ? 'success' : node.freshness === 'stale' ? 'warning' : 'default'} variant="outlined" />;
}
function Controls({ auto, setAuto, busy, refresh }: { auto: boolean; setAuto: (value: boolean) => void; busy: boolean; refresh: () => void }) {
  return <Stack direction="row" sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
    <FormControlLabel control={<Switch size="small" checked={auto} onChange={(_, checked) => setAuto(checked)} />} label={<Typography variant="body2">Автообновление · 10 с</Typography>} />
    <Button variant="outlined" onClick={refresh} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <span aria-hidden="true">↻</span>}>Обновить</Button>
  </Stack>;
}
function QueryProblem<T>({ query, label = 'данные' }: { query: QueryState<T>; label?: string }) {
  if (!query.error) return null;
  const error = query.error;
  const connection = !(error instanceof ApiError) || error.status >= 500;
  return <Alert severity="error" sx={{ my: 2 }}>
    {connection ? 'Нет подтверждения связи с сервером.' : `Не удалось обновить ${label}.`}{' '}
    {query.data ? 'Показаны последние успешно полученные данные.' : 'Данные пока не загружены.'}{' '}
    {autoError(error)} Обновите вручную или дождитесь автоматического обновления.
  </Alert>;
}
function autoError(error: unknown) {
  if (error instanceof ApiError && error.status === 400) return 'Попробуйте выбрать другой период.';
  return '';
}
function Loading({ text = 'Загружаем данные…' }: { text?: string }) {
  return <Stack direction="row" role="status" sx={{ py: 5, gap: 2, alignItems: 'center' }}><CircularProgress size={24} /><Typography>{text}</Typography></Stack>;
}
function Caption({ children }: { children: React.ReactNode }) { return <Typography variant="body2" color="text.secondary">{children}</Typography>; }
function Ram({ node, large = false }: { node: NodeState; large?: boolean }) {
  const m = node.latest?.measurement.memory;
  const ratio = availableRatio(m?.availableBytes, m?.totalBytes);
  return <>
    <Typography variant={large ? 'h4' : 'h6'} component="div" sx={{ fontVariantNumeric: 'tabular-nums' }}>{bytes(m?.availableBytes)}</Typography>
    <Caption>доступно из {bytes(m?.totalBytes)}</Caption>
    {ratio !== null && <LinearProgress variant="determinate" value={ratio} color="secondary" aria-label="Доля доступной RAM" sx={{ my: 1.2, height: 5, borderRadius: 2 }} />}
    {large && <Caption>Свободно: {bytes(m?.freeBytes)}</Caption>}
  </>;
}
function NodeVolumes({ node }: { node: NodeState }) {
  const fs = node.latest?.measurement.filesystems;
  if (fs == null) return <Caption>Нет данных о томах</Caption>;
  if (!fs.length) return <Caption>Подходящих томов нет</Caption>;
  return <Stack sx={{ gap: .7 }}>{fs.slice(0, 2).map(volume => <Box key={volume.mountPoint} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
    <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{volume.mountPoint}</Typography><Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>{bytes(volume.availableBytes)}</Typography>
  </Box>)}{fs.length > 2 && <Caption>Ещё томов: {fs.length - 2}</Caption>}</Stack>;
}
function NodeRow({ node, match, indicators }: { node: NodeState; match: Match; indicators: React.ReactNode }) {
  return <Paper variant="outlined" sx={{ p: 2.5 }}>
    <Box sx={grid}>
      <Box sx={{ minWidth: 0 }}>
        <Link component={RouterLink} to={`/nodes/${node.nodeId}`} variant="h6" underline="hover" sx={{ overflowWrap: 'anywhere' }}>{node.info.hostname}</Link>
        <Caption>{node.info.os === 'linux' ? 'Linux' : 'Windows'} · {node.info.architecture}</Caption>
        <Box sx={{ mt: 1.2 }}><Freshness node={node} /></Box>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>Получено: {dateTime(node.lastReceivedAt, true)}</Typography>
      </Box>
      <Box><Caption>Загрузка CPU</Caption><Typography variant="h6" component="div" sx={{ mt: .5 }}>{percent(node.latest?.measurement.cpu.usagePercent)}</Typography></Box>
      <Box><Caption>Доступная RAM</Caption><Box sx={{ mt: .5 }}><Ram node={node} /></Box></Box>
      <Box><Caption>Доступно на томах</Caption><Box sx={{ mt: 1 }}><NodeVolumes node={node} /></Box></Box>
    </Box>
    {match.status !== 'idle' && <Box sx={{ mt: 2 }}>
      <Chip size="small" label={matchLabels[match.status]} color={match.status === 'fits' ? 'success' : match.status === 'fails' ? 'warning' : 'default'} />
      {match.reasons.map(reason => <Typography key={reason} variant="body2" sx={{ mt: .5 }}>{reason}</Typography>)}
      {match.volumes.length > 0 && <Typography variant="body2" sx={{ mt: .5, overflowWrap: 'anywhere' }}>Тома с требуемым доступным местом: {match.volumes.join(', ')}</Typography>}
    </Box>}
    {indicators}
  </Paper>;
}
function Overview({ thresholds, setThresholds }: { thresholds: LimitInputs; setThresholds: (value: LimitInputs) => void }) {
  const [auto, setAuto] = useState(true);
  const query = useLiveQuery('nodes', getNodes, auto);
  const data = query.data;
  const [inputs, setInputs] = useState<LimitInputs>({ cpu: '', ram: '', disk: '' });
  const [view, setView] = useState('all');
  const parsed = parseLimits(inputs), threshold = parseLimits(thresholds), tick = useMonotonicTick();
  const now = data ? serverNow(data.evaluatedAt, query.confirmedMonotonic ?? tick, tick) : 0;
  const entries = (data?.items ?? []).map(original => {
    const node: NodeState = original.freshness === 'fresh' && original.lastReceivedAt && now - Date.parse(original.lastReceivedAt) > data!.staleAfterSeconds * 1000 ? { ...original, freshness: 'stale' } : original;
    const match: Match = parsed.valid ? matchNode(node, parsed.limits, now, data!.staleAfterSeconds, query.error != null) : { status: 'unknown', reasons: ['Исправьте условия отбора'], volumes: [] };
    return { node, match };
  });
  return <>
    <Stack direction={{ xs: 'column', md: 'row' }} sx={{ mb: 3, justifyContent: 'space-between', gap: 2 }}>
      <Box><Typography variant="h3" component="h1">Обзор узлов</Typography><Typography color="text.secondary" sx={{ mt: 1 }}>Ресурсы компьютеров вашей локальной сети</Typography></Box>
      <Controls auto={auto} setAuto={setAuto} busy={query.loading} refresh={query.refresh} />
    </Stack>
    <Paper variant="outlined" sx={{ p: 2.5, mb: 3 }}>
      <Typography variant="h6" component="h2">Отбор по текущим ресурсам</Typography>
      <Caption>Последний свежий снимок, не средние за историю. CPU ≤ максимум; available RAM ≥ минимум; место ≥ минимум на одном конкретном томе. 1 ГиБ = 1024³ байт.</Caption>
      <LimitFields value={inputs} onChange={setInputs} />
      <ToggleButtonGroup exclusive size="small" value={view} aria-label="Результаты отбора" onChange={(_, value: string | null) => { if (value) setView(value); }} sx={{ mt: 2, flexWrap: 'wrap' }}>
        <ToggleButton value="all">Все</ToggleButton>
        {(['fits', 'fails', 'unknown'] as const).map(status => <ToggleButton value={status} key={status}>{matchLabels[status]} · {entries.filter(e => e.match.status === status).length}</ToggleButton>)}
      </ToggleButtonGroup>
      {!parsed.valid && <Alert severity="error" sx={{ mt: 2 }}>Исправьте условия отбора; положительные результаты не определяются.</Alert>}
    </Paper>
    <ThresholdSettings value={thresholds} onChange={setThresholds} />
    <QueryProblem query={query} />
    {!data && query.loading && <Loading />}
    {data && <>
      <Stack direction="row" sx={{ mb: 3, gap: 1, flexWrap: 'wrap' }}>
        <Chip label={`Всего узлов: ${data.items.length}`} />
        <Chip label={`Свежие данные: ${entries.filter(e => e.node.freshness === 'fresh').length}`} color="success" variant="outlined" />
        <Chip label={`Устаревшие: ${entries.filter(e => e.node.freshness === 'stale').length}`} color="warning" variant="outlined" />
      </Stack>
      {!data.items.length ? <Paper variant="outlined" sx={{ p: { xs: 3, md: 5 } }}>
        <Typography variant="h5" component="h2" gutterBottom>Узлы ещё не подключены</Typography>
        <Typography color="text.secondary">Запустите сборщик метрик на компьютере и укажите адрес этого сервера. После регистрации узел появится здесь автоматически.</Typography>
      </Paper> : <Stack spacing={2}>{entries.filter(entry => view === 'all' || entry.match.status === view).map(({ node, match }) => <NodeRow key={node.nodeId} node={node} match={match}
        indicators={<Indicators node={node} limits={threshold.limits} valid={threshold.valid} now={now} staleSeconds={data.staleAfterSeconds} failed={query.error != null} />} />)}
        {!entries.some(e => view === 'all' || e.match.status === view) && <Alert severity="info">Узлов с таким результатом нет. Измените условия или выберите «Все».</Alert>}
      </Stack>}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>Состояние на {dateTime(data.evaluatedAt)} · Порог свежести: {data.staleAfterSeconds} с</Typography>
      {data.items.some(n => n.freshness === 'stale') && <Caption>Устаревшие измерения не подтверждают выключение компьютера.</Caption>}
    </>}
  </>;
}
function Field({ name, value }: { name: string; value: React.ReactNode }) {
  return <Box sx={{ minWidth: 0 }}><Caption>{name}</Caption><Typography sx={{ mt: .5, overflowWrap: 'anywhere' }}>{value ?? 'Нет данных'}</Typography></Box>;
}
function NodePage({ thresholds, setThresholds }: { thresholds: LimitInputs; setThresholds: (value: LimitInputs) => void }) {
  const { nodeId = '' } = useParams();
  const [auto, setAuto] = useState(true), [period, setPeriod] = useState(15);
  const query = useLiveQuery(`node:${nodeId}`, signal => getNode(nodeId, signal), auto);
  const missing = query.error instanceof ApiError && query.error.status === 404;
  const history = useLiveQuery(query.data && !missing ? `history:${nodeId}:${period}` : null, signal => loadHistory(nodeId, period, signal, undefined, serverNow(query.data!.evaluatedAt, query.confirmedMonotonic ?? performance.now(), performance.now())), auto);
  const window = history.data;
  const analysis = useLiveQuery(window && !history.error && !missing ? `analysis:${nodeId}:${window.from}:${window.to}` : null,
    signal => getAnalysis(nodeId, window!.from, window!.to, signal), false);
  const data = query.data, tick = useMonotonicTick(), threshold = parseLimits(thresholds);
  const now = data ? serverNow(data.evaluatedAt, query.confirmedMonotonic ?? tick, tick) : 0;
  const original = data?.node;
  const node = original?.freshness === 'fresh' && original.lastReceivedAt && now - Date.parse(original.lastReceivedAt) > data!.staleAfterSeconds * 1000 ? { ...original, freshness: 'stale' as const } : original;
  const latest = node?.latest;
  return <>
    <Breadcrumbs sx={{ mb: 2 }}><Link component={RouterLink} to="/">Все узлы</Link><Typography color="text.secondary">Состояние узла</Typography></Breadcrumbs>
    {missing ? <Paper variant="outlined" sx={{ p: 4 }}><Typography variant="h4" component="h1" gutterBottom>Узел не найден</Typography><Typography sx={{ mb: 2 }}>Возможно, ссылка устарела или узел ещё не зарегистрирован на этом сервере.</Typography><Button component={RouterLink} to="/" variant="contained">К списку узлов</Button></Paper> : <>
      <Stack direction={{ xs: 'column', md: 'row' }} sx={{ mb: 3, justifyContent: 'space-between', gap: 2 }}>
        <Box sx={{ minWidth: 0 }}><Typography variant="h3" component="h1" sx={{ overflowWrap: 'anywhere' }}>{node?.info.hostname ?? 'Состояние узла'}</Typography>
          {node && <Stack direction="row" sx={{ mt: 1.5, gap: 1 }}><Chip size="small" label={node.info.os === 'linux' ? 'Linux' : 'Windows'} /><Freshness node={node} /></Stack>}
        </Box>
        <Controls auto={auto} setAuto={setAuto} busy={query.loading || history.loading} refresh={() => { query.refresh(); history.refresh(); analysis.refresh(); }} />
      </Stack>
      <QueryProblem query={query} />
      {!data && query.loading && <Loading />}
      {node && data && <>
        {node.freshness === 'no_data' && <Alert severity="info" sx={{ mb: 3 }}>Узел зарегистрирован, измерений ещё нет. Первый снимок поступит после полного интервала работы сборщика метрик.</Alert>}
        {node.freshness === 'stale' && <Alert severity="warning" sx={{ mb: 3 }}>Данные устарели. Показан последний принятый снимок; это не подтверждает выключение узла.</Alert>}
        {query.error != null && <Caption>Свежесть показана на момент последнего успешного ответа сервера.</Caption>}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 1fr' }, gap: 2, my: 3 }}>
          <Paper variant="outlined" sx={{ p: 3 }}><Caption>Загрузка CPU</Caption><Typography variant="h4" component="div" sx={{ my: 1 }}>{percent(latest?.measurement.cpu.usagePercent)}</Typography><Caption>{latest ? `Среднее за ${(latest.measurement.cpu.sampleDurationMs / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} с` : 'Ожидаем первое измерение'}</Caption></Paper>
          <Paper variant="outlined" sx={{ p: 3 }}><Caption>Доступная RAM</Caption><Box sx={{ mt: 1 }}><Ram node={node} large /></Box></Paper>
          <Paper variant="outlined" sx={{ p: 3 }}><Caption>Последнее получение</Caption><Typography variant="h4" component="div" sx={{ my: 1 }}>{dateTime(node.lastReceivedAt, true)}</Typography><Caption>{dateTime(node.lastReceivedAt)}</Caption></Paper>
        </Box>
        <ThresholdSettings value={thresholds} onChange={setThresholds} />
        <Indicators node={node} limits={threshold.limits} valid={threshold.valid} now={now} staleSeconds={data.staleAfterSeconds} failed={query.error != null} />
        <Paper variant="outlined" sx={{ p: 3, my: 3 }}>
          <Typography variant="h6" component="h2" sx={{ mb: 2 }}>Об узле</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, 1fr)' }, gap: 2.5 }}>
            <Field name="Операционная система" value={node.info.osVersion} /><Field name="Логических CPU" value={node.info.logicalCpuCount} />
            <Field name="Архитектура" value={node.info.architecture} /><Field name="Сборщик метрик" value={node.info.collectorVersion} />
            <Field name="Адрес узла" value={node.lastSourceAddress} /><Field name="Зарегистрирован" value={dateTime(node.registeredAt)} />
          </Box>
          <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 2, overflowWrap: 'anywhere' }}>Идентификатор узла: {node.nodeId}</Typography>
        </Paper>
        <Box sx={{ mb: 4 }}>
          <Typography variant="h5" component="h2" sx={{ mb: 2 }}>Файловые системы</Typography>
          {latest?.measurement.filesystems == null ? <Alert severity="info">Сведения о файловых системах недоступны.</Alert> : !latest.measurement.filesystems.length ? <Alert severity="info">Локальных постоянных томов для наблюдения нет.</Alert> :
            <TableContainer component={Paper} variant="outlined" tabIndex={0} role="region" aria-label="Таблица файловых систем, прокручивается по горизонтали">
              <Table sx={{ minWidth: 650 }} size="small"><TableHead><TableRow><TableCell>Том</TableCell><TableCell>Тип</TableCell><TableCell align="right">Общий объём</TableCell><TableCell align="right">Свободно</TableCell><TableCell align="right">Доступно</TableCell></TableRow></TableHead>
                <TableBody>{latest.measurement.filesystems.map(f => <TableRow key={f.mountPoint}><TableCell sx={{ maxWidth: 260, overflowWrap: 'anywhere', py: 2 }}><Typography variant="body2" sx={{ fontWeight: 600 }}>{f.mountPoint}</Typography><Typography variant="caption" color="text.secondary">{f.device ?? 'Устройство неизвестно'}</Typography></TableCell><TableCell>{f.fsType ?? 'Нет данных'}</TableCell><TableCell align="right">{bytes(f.totalBytes)}</TableCell><TableCell align="right">{bytes(f.freeBytes)}</TableCell><TableCell align="right">{bytes(f.availableBytes)}</TableCell></TableRow>)}</TableBody>
              </Table>
            </TableContainer>}
          <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 1 }}>Доступно — учётной записи сборщика; свободно — на всём томе. Неизвестное значение показано как «Нет данных». 1 ГиБ = 1024³ байт.</Typography>
        </Box>
        <Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ mb: 1, justifyContent: 'space-between', gap: 2 }}><Typography variant="h5" component="h2">История ресурсов</Typography>
            <ToggleButtonGroup exclusive size="small" value={period} aria-label="Период истории" onChange={(_, value: number | null) => { if (value !== null) setPeriod(value); }}>
              <ToggleButton value={15}>15 минут</ToggleButton><ToggleButton value={60}>1 час</ToggleButton><ToggleButton value={1440}>24 часа</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          <Caption>Временная ось — получение сервером. Часовой пояс: {timeZone}. RAM — доступная память, без swap.</Caption>
          <QueryProblem query={history} label="историю" />
          <Averages data={analysis.data} updating={analysis.loading} error={analysis.error ?? history.error ?? query.error} />
          <CsvExport key={`${nodeId}:${period}`} nodeId={nodeId} from={window?.from} to={window?.to} disabled={history.error != null || query.error != null} />
          {!history.data && history.loading && <Loading text="Загружаем историю…" />}
          {history.data && <>
            <Typography variant="body2" color="text.secondary" sx={{ my: 2 }}>{dateTime(history.data.from)} — {dateTime(history.data.to)} · Измерений: {history.data.items.length}</Typography>
            {history.data.truncated && <Alert severity="warning" sx={{ mb: 2 }}>История загружена не полностью: показаны первые {history.data.items.length} измерений периода. Выберите более короткий период.</Alert>}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2 }}>
              <HistoryChart data={history.data} metric="cpu" staleSeconds={data.staleAfterSeconds} /><HistoryChart data={history.data} metric="ram" staleSeconds={data.staleAfterSeconds} />
            </Box>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>Неизвестные значения и разрывы больше {data.staleAfterSeconds} с не соединяются линией.</Typography>
          </>}
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>Измерено на узле: {dateTime(latest?.measurement.measuredAt)} · Принято сервером: {dateTime(node.lastReceivedAt)}</Typography>
        <Caption>Состояние на {dateTime(data.evaluatedAt)} · Порог свежести: {data.staleAfterSeconds} с</Caption>
      </>}
    </>}
  </>;
}
export function App() {
  const [thresholds, setThresholds] = useState<LimitInputs>({ cpu: '80', ram: '2', disk: '10' });
  return <>
    <Box component="a" href="#main-content" onClick={event => { event.preventDefault(); const main = document.getElementById('main-content'); main?.focus(); main?.scrollIntoView(); }} sx={{ position: 'absolute', top: -100, left: 16, zIndex: 1500, p: 1, bgcolor: 'white', '&:focus': { top: 8 } }}>К содержимому</Box>
    <AppBar position="static" elevation={0} color="inherit" sx={{ borderBottom: '1px solid', borderColor: 'divider' }}><Container maxWidth="lg"><Toolbar disableGutters sx={{ gap: 1.5 }}>
      <Box aria-hidden="true" sx={{ width: 30, height: 30, borderRadius: 1, bgcolor: 'primary.main', color: 'white', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700 }}>LM</Box>
      <Link component={RouterLink} to="/" color="text.primary" underline="none" variant="h6">LANmeter</Link>
      <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto', display: { xs: 'none', sm: 'block' } }}>Мониторинг локальной сети</Typography>
    </Toolbar></Container></AppBar>
    <Container component="main" id="main-content" tabIndex={-1} maxWidth="lg" sx={{ py: { xs: 3, md: 5 } }}>
      <Routes><Route path="/" element={<Overview thresholds={thresholds} setThresholds={setThresholds} />} /><Route path="/nodes/:nodeId" element={<NodePage thresholds={thresholds} setThresholds={setThresholds} />} /><Route path="*" element={<Alert severity="info">Страница не найдена. <Link component={RouterLink} to="/">Перейти к узлам</Link></Alert>} /></Routes>
      <Typography variant="caption" color="text.secondary" component="footer" sx={{ mt: 5, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>LANmeter · Время в интерфейсе: {timeZone}</Typography>
    </Container>
  </>;
}
