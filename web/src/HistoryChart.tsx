import { useEffect, useRef, useState } from 'react';
import { Box, Paper, Typography } from '@mui/material';
import { dateTime, percent, segments, series } from './format.ts';
import type { HistoryWindow } from './model.ts';

export function HistoryChart({ data, metric, staleSeconds }: { data: HistoryWindow; metric: 'cpu' | 'ram'; staleSeconds: number }) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(entries => setWidth(Math.max(250, entries[0].contentRect.width)));
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const title = metric === 'cpu' ? 'Загрузка CPU' : 'Доступная RAM';
  const unit = metric === 'cpu' ? '%' : 'ГиБ';
  const points = series(data.items, metric);
  const known = points.filter(p => p.value !== null);
  const max = metric === 'cpu' ? 100 : Math.max(1, ...known.map(p => p.value!)) * 1.15;
  const from = Date.parse(data.from), to = Date.parse(data.to);
  const left = 44, right = width - 18, top = 18, bottom = 178;
  const x = (at: number) => left + (at - from) / (to - from) * (right - left);
  const y = (value: number) => bottom - value / max * (bottom - top);
  const index = Math.min(selected ?? points.length - 1, points.length - 1);
  const point = points[index];
  const value = !point || point.value === null ? 'Нет данных' : metric === 'cpu' ? percent(point.value) : `${point.value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ГиБ`;
  const color = metric === 'cpu' ? '#2563a6' : '#008575';
  const ticks = width < 450 ? 2 : 4;
  const inspect = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!points.length) return;
    const at = from + (event.clientX - event.currentTarget.getBoundingClientRect().left - left) / (right - left) * (to - from);
    let lo = 0, hi = points.length - 1;
    while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (points[mid].at < at) lo = mid + 1; else hi = mid; }
    if (lo > 0 && Math.abs(points[lo - 1].at - at) < Math.abs(points[lo].at - at)) lo--;
    setSelected(lo);
  };
  return <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 }, minWidth: 0 }}>
    <Typography variant="h6" component="h3">{title}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ minHeight: 42, mt: 1 }} aria-live="off">
      {point ? `${dateTime(new Date(point.at).toISOString())} · ${value}` : 'В этом периоде измерений нет'}
    </Typography>
    <Box ref={container}>
      <svg width="100%" height="220" viewBox={`0 0 ${width} 220`} role="img" aria-label={`${title}, ${unit}, время приёма сервером`} onPointerMove={inspect} onPointerDown={inspect}>
        <desc>Неизвестные значения и разрывы связи не соединяются линией. Точные значения доступны ползунком под графиком.</desc>
        <text x="3" y="12" fontSize="11" fill="#526579">{unit}</text>
        {[0, 0.5, 1].map(f => <g key={f}>
          <line x1={left} x2={right} y1={y(max * f)} y2={y(max * f)} stroke="#e1e8ef" />
          <text x={left - 7} y={y(max * f) + 4} textAnchor="end" fontSize="11" fill="#526579">{(max * f).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}</text>
        </g>)}
        {Array.from({ length: ticks + 1 }, (_, i) => <text key={i} x={left + (right - left) * i / ticks} y="200" textAnchor={i === 0 ? 'start' : i === ticks ? 'end' : 'middle'} fontSize="11" fill="#526579">
          {new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date(from + (to - from) * i / ticks))}
        </text>)}
        {segments(points, staleSeconds * 1000).map((part, i) => part.length === 1 ? <circle key={i} cx={x(part[0].at)} cy={y(part[0].value!)} r="3" fill={color} /> :
          <path key={i} d={part.map((p, j) => `${j ? 'L' : 'M'}${x(p.at).toFixed(2)},${y(p.value!).toFixed(2)}`).join(' ')} fill="none" stroke={color} strokeWidth="2.5" />)}
        {point && point.value !== null && <g>
          <line x1={x(point.at)} x2={x(point.at)} y1={top} y2={bottom} stroke={color} strokeDasharray="3 4" opacity=".4" />
          <circle cx={x(point.at)} cy={y(point.value)} r="4" fill={color} stroke="white" strokeWidth="2" />
        </g>}
        {!known.length && <text x={(left + right) / 2} y="100" textAnchor="middle" fontSize="13" fill="#526579">{points.length ? 'Показатель недоступен' : 'Нет измерений'}</text>}
      </svg>
    </Box>
    <Box component="input" type="range" min={0} max={Math.max(points.length - 1, 0)} value={Math.max(index, 0)} disabled={points.length < 2}
      aria-label={`Измерение: ${title}`} aria-valuetext={point ? `${dateTime(new Date(point.at).toISOString())}, ${value}` : 'Нет измерений'}
      onChange={event => setSelected(Number(event.target.value))} sx={{ width: '100%', accentColor: color }} />
    <Typography variant="caption" color="text.secondary">Наведите на график или выберите измерение ползунком.</Typography>
  </Paper>;
}
