import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import type { AnalysisResult, NodeState } from './model.ts';
import { currentProblem, parseLimits, thresholdState } from './analysis.ts';
import type { LimitInputs, Limits } from './analysis.ts';
import { bytes, dateTime, percent } from './format.ts';
import { downloadCsv } from './api.ts';

export function useMonotonicTick() {
  const [now, setNow] = useState(performance.now());
  useEffect(() => { const timer = setInterval(() => setNow(performance.now()), 1000); return () => clearInterval(timer); }, []);
  return now;
}
export function LimitFields({ value, onChange, threshold = false }: { value: LimitInputs; onChange: (value: LimitInputs) => void; threshold?: boolean }) {
  const parsed = parseLimits(value);
  return <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, gap: 2, mt: 2 }}>
    {(['cpu', 'ram', 'disk'] as const).map(key => <TextField key={key} size="small" value={value[key]}
      label={{ cpu: 'Максимум CPU, %', ram: 'Минимум available RAM, ГиБ', disk: 'Минимум available на одном томе, ГиБ' }[key]}
      onChange={event => onChange({ ...value, [key]: event.target.value })}
      error={!!parsed.errors[key]} helperText={parsed.errors[key] ?? (threshold ? 'Пусто — индикатор отключён' : 'Пусто — без ограничения')}
      slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': `${threshold ? 'Порог' : 'Отбор'} ${key}` } }} />)}
  </Box>;
}
export function ThresholdSettings({ value, onChange }: { value: LimitInputs; onChange: (value: LimitInputs) => void }) {
  return <Paper variant="outlined" sx={{ p: 2.5, my: 3 }}>
    <Typography variant="h6" component="h2">Пороговые индикаторы</Typography>
    <Typography variant="body2" color="text.secondary">Настройки этого сеанса, не нормативы. CPU срабатывает строго выше максимума, RAM и каждый том — строго ниже минимума. Равенство допустимо.</Typography>
    <LimitFields value={value} onChange={onChange} threshold />
  </Paper>;
}
export function Indicators({ node, limits, valid, now, staleSeconds, failed }: { node: NodeState; limits: Limits; valid: boolean; now: number; staleSeconds: number; failed: boolean }) {
  const problem = !valid ? 'Исправьте пороги' : currentProblem(node, now, staleSeconds, failed);
  const m = node.latest?.measurement;
  function badge(label: string, value: number | null | undefined, limit: number | null, kind: 'max' | 'min') {
    const state = thresholdState(value, limit, kind, problem);
    if (state === 'disabled') return null;
    return <Chip key={label} size="small" variant="outlined" color={state === 'warning' ? 'warning' : state === 'normal' ? 'success' : 'default'}
      label={`${label}: ${state === 'warning' ? 'порог нарушен' : state === 'normal' ? 'в пределах' : problem ?? 'нет значения'}`} />;
  }
  return <Stack direction="row" aria-label="Индикаторы ресурсов" sx={{ gap: 1, flexWrap: 'wrap', mt: 1.5, '& .MuiChip-root': { height: 'auto', minHeight: 24, maxWidth: '100%' }, '& .MuiChip-label': { whiteSpace: 'normal', py: .5, overflowWrap: 'anywhere' } }}>
    {badge('CPU', m?.cpu.usagePercent, limits.cpuMax, 'max')}
    {badge('RAM', m?.memory.availableBytes, limits.ramMinBytes, 'min')}
    {m?.filesystems?.length ? m.filesystems.map(f => badge(`Том ${f.mountPoint}`, f.availableBytes, limits.diskMinBytes, 'min')) :
      limits.diskMinBytes !== null && <Chip size="small" variant="outlined" label={`Тома: ${problem ?? (m?.filesystems === null ? 'нет данных' : 'нет наблюдаемых томов')}`} />}
  </Stack>;
}
export function Averages({ data, updating, error }: { data?: AnalysisResult; updating: boolean; error?: unknown }) {
  // Old values after a failed refresh are not presented as a successful analysis.
  if (error) return <Alert severity="error" sx={{ my: 2 }}>Средние не обновлены. Повторите обновление; прежние результаты скрыты.</Alert>;
  if (!data) return <Typography role="status" sx={{ my: 2 }}>{updating ? 'Рассчитываем средние по полному окну…' : 'Выберите период для анализа.'}</Typography>;
  const label = { unavailable: 'Нет известных значений', single: 'Единственное наблюдение', partial: 'Часть значений неизвестна', observed: 'По имеющимся наблюдениям' };
  return <Paper variant="outlined" sx={{ p: 3, my: 2 }}>
    <Typography variant="h6" component="h3">Средние по наблюдениям</Typography>
    <Typography variant="body2" color="text.secondary">Полная сохранённая выборка: {data.totalMeasurements} измерений. {dateTime(data.from)} — {dateTime(data.to)} (конец не включён).</Typography>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 3, my: 2 }}>
      {([['CPU', data.cpu, percent], ['Доступная RAM', data.ramAvailable, bytes]] as const).map(([name, metric, format]) => <Box key={name}>
        <Typography color="text.secondary">{name}</Typography><Typography variant="h4" component="div">{format(metric.mean)}</Typography>
        <Typography variant="body2">{label[metric.status]} · Известно: {metric.knownCount}, неизвестно: {metric.unknownCount}</Typography>
        <Typography variant="caption" color="text.secondary">Известные точки: {dateTime(metric.firstReceivedAt)} — {dateTime(metric.lastReceivedAt)}</Typography>
      </Box>)}
    </Box>
    <Typography variant="body2" color="text.secondary">Простое среднее известных значений, каждое наблюдение с равным весом. Ось — receivedAt сервера; интервалы CPU не служат весами. Не оценка всего времени периода и не гарантия вычислительной мощности.</Typography>
    <Typography variant="body2" sx={{ mt: 1 }}>Разрывов между снимками &gt; {data.gapThresholdSeconds} с: {data.gapCount}. Максимальный интервал: {data.maxGapSeconds.toLocaleString('ru-RU')} с. Неизвестные участки не восстанавливаются.</Typography>
    <Typography variant="caption" color="text.secondary">Снимок БД на {dateTime(data.generatedAt)}. Границы окна и промежутки без наблюдений не считаются покрытыми данными.</Typography>
  </Paper>;
}
export function CsvExport({ nodeId, from, to, disabled }: { nodeId: string; from?: string; to?: string; disabled: boolean }) {
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ busy: boolean; loaded: number; total: number | null; message?: string; error?: string; from?: string; to?: string }>({ busy: false, loaded: 0, total: null });
  useEffect(() => () => { active.current?.abort(); }, []);
  async function save() {
    if (!from || !to || active.current) return;
    const controller = new AbortController(); active.current = controller;
    setState({ busy: true, loaded: 0, total: null, from, to });
    try {
      const file = await downloadCsv(nodeId, from, to, controller.signal, (loaded, total) => { if (!controller.signal.aborted) setState({ busy: true, loaded, total, from, to }); });
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(file.blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = file.filename; document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setState({ busy: false, loaded: file.blob.size, total: file.blob.size, from, to,
        message: `CSV получен полностью: ${file.measurements} измерений, ${file.filesystems} строк томов. ${file.filename}` });
    } catch (error) {
      if (!controller.signal.aborted) setState({ busy: false, loaded: 0, total: null, error: error instanceof Error ? error.message : 'Ошибка CSV', from, to });
    } finally { if (active.current === controller) active.current = null; }
  }
  return <Box sx={{ my: 2 }}>
    <Button variant="outlined" onClick={() => { void save(); }} disabled={disabled || !from || !to || state.busy}>Скачать полный CSV</Button>
    {state.busy && <Button sx={{ ml: 1 }} onClick={() => { active.current?.abort(); active.current = null; setState({ busy: false, loaded: 0, total: null, message: 'Выгрузка отменена' }); }}>Отменить выгрузку</Button>}
    <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 1 }}>Полное закреплённое окно, независимо от лимита графиков. CPU/RAM — только строки measurement; тома — строки filesystem; итог summary подтверждает число записей. UTF-8, UTC, байты; пустая ячейка — неизвестно/неприменимо.</Typography>
    {state.busy && <Box role="status" sx={{ mt: 1 }}><Typography variant="body2">{state.loaded ? `Получено ${bytes(state.loaded)}${state.total === null ? '' : ` из ${bytes(state.total)}`}` : 'Сервер готовит полный снимок CSV…'}</Typography><LinearProgress variant={state.total ? 'determinate' : 'indeterminate'} value={state.total ? state.loaded / state.total * 100 : undefined} /></Box>}
    {(state.busy || state.message) && state.from && <Typography variant="caption" component="p">Окно выгрузки: {dateTime(state.from)} — {dateTime(state.to)}</Typography>}
    {state.message && <Alert severity="info" sx={{ mt: 1, overflowWrap: 'anywhere' }}>{state.message}</Alert>}
    {state.error && <Alert severity="error" sx={{ mt: 1 }}>Выгрузка не сохранена: {state.error}. Повторите попытку (предел ожидания 120 с).</Alert>}
  </Box>;
}
