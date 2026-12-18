'use client';

import React, { useState } from 'react';
import {
    ResponsiveContainer,
    AreaChart,
    Area,
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
} from 'recharts';

export interface TelemetryPoint {
    time: string;
    elapsedSec: number;
    label: string;
    tps: number;
    p50_us: number;
    p90_us: number;
    p99_us: number;
}

interface RunAnalyticsChartsProps {
    data: TelemetryPoint[];
}

export default function RunAnalyticsCharts({ data }: RunAnalyticsChartsProps) {
    const [showP50, setShowP50] = useState(true);
    const [showP90, setShowP90] = useState(true);
    const [showP99, setShowP99] = useState(true);

    if (data.length === 0) {
        return (
            <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-12 text-center font-mono text-xs text-[#94a3b8]">
                No time-series telemetry samples recorded for this run yet.
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* 1. Throughput Over Time (TPS) */}
            <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-6 shadow-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-5 gap-2">
                    <div>
                        <h2 className="text-sm font-mono uppercase tracking-wider text-white">
                            Throughput Over Time (TPS)
                        </h2>
                        <p className="text-xs text-[#94a3b8] mt-0.5">
                            Combined orders/sec processed across benchmark workers (1s buckets).
                        </p>
                    </div>
                    <span className="text-[11px] font-mono text-blue-400 bg-blue-950/40 border border-blue-800/40 px-2.5 py-1 rounded">
                        {data.length} {data.length === 1 ? 'sample' : 'samples'}
                    </span>
                </div>

                <div style={{ width: '100%', height: 288 }}>
                    <ResponsiveContainer width="100%" height={288}>
                        <AreaChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                            <defs>
                                <linearGradient id="tpsAreaGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.0} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="#262d3d" vertical={false} />
                            <XAxis
                                dataKey="label"
                                stroke="#94a3b8"
                                tick={{ fontSize: 11, fontFamily: 'monospace' }}
                                tickLine={false}
                            />
                            <YAxis
                                stroke="#94a3b8"
                                tick={{ fontSize: 11, fontFamily: 'monospace' }}
                                tickLine={false}
                                tickFormatter={(val: number) => val.toLocaleString()}
                            />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: '#181c25',
                                    borderColor: '#262d3d',
                                    borderRadius: '8px',
                                    fontFamily: 'monospace',
                                    fontSize: '12px',
                                    color: '#f8fafc',
                                }}
                                formatter={(value: any) => [
                                    `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 })} TPS`,
                                    'Throughput',
                                ]}
                                labelFormatter={(label) => `Elapsed: ${label}`}
                            />
                            <Area
                                type="monotone"
                                dataKey="tps"
                                stroke="#60a5fa"
                                strokeWidth={2}
                                fillOpacity={1}
                                fill="url(#tpsAreaGrad)"
                                isAnimationActive={false}
                            />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </div>

            {/* 2. Latency Percentiles Over Time (p50, p90, p99) */}
            <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-6 shadow-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-5 gap-3">
                    <div>
                        <h2 className="text-sm font-mono uppercase tracking-wider text-white">
                            Latency Percentiles Over Time <span className="normal-case">(µs)</span>
                        </h2>
                        <p className="text-xs text-[#94a3b8] mt-0.5">
                            Toggle series below to isolate median (p50) and p90 from p99 tail spikes.
                        </p>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-xs">
                        <button
                            type="button"
                            onClick={() => setShowP50((v) => !v)}
                            className={`px-2.5 py-1 rounded border transition-colors ${
                                showP50
                                    ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-400'
                                    : 'bg-[#090a0f] border-[#262d3d] text-slate-500'
                            }`}
                        >
                            p50
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowP90((v) => !v)}
                            className={`px-2.5 py-1 rounded border transition-colors ${
                                showP90
                                    ? 'bg-amber-950/60 border-amber-700/60 text-amber-400'
                                    : 'bg-[#090a0f] border-[#262d3d] text-slate-500'
                            }`}
                        >
                            p90
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowP99((v) => !v)}
                            className={`px-2.5 py-1 rounded border transition-colors ${
                                showP99
                                    ? 'bg-rose-950/60 border-rose-700/60 text-rose-400'
                                    : 'bg-[#090a0f] border-[#262d3d] text-slate-500'
                            }`}
                        >
                            p99
                        </button>
                    </div>
                </div>

                <div style={{ width: '100%', height: 288 }}>
                    <ResponsiveContainer width="100%" height={288}>
                        <LineChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#262d3d" vertical={false} />
                            <XAxis
                                dataKey="label"
                                stroke="#94a3b8"
                                tick={{ fontSize: 11, fontFamily: 'monospace' }}
                                tickLine={false}
                            />
                            <YAxis
                                stroke="#94a3b8"
                                tick={{ fontSize: 11, fontFamily: 'monospace' }}
                                tickLine={false}
                                tickFormatter={(val: number) => `${val.toLocaleString()} µs`}
                            />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: '#181c25',
                                    borderColor: '#262d3d',
                                    borderRadius: '8px',
                                    fontFamily: 'monospace',
                                    fontSize: '12px',
                                    color: '#f8fafc',
                                }}
                                formatter={(value: any, name: any) => [
                                    `${Number(value).toFixed(2)} µs`,
                                    String(name).toUpperCase(),
                                ]}
                                labelFormatter={(label) => `Elapsed: ${label}`}
                            />
                            {showP50 && (
                                <Line
                                    type="monotone"
                                    dataKey="p50_us"
                                    name="p50"
                                    stroke="#34d399"
                                    strokeWidth={2}
                                    dot={false}
                                    isAnimationActive={false}
                                />
                            )}
                            {showP90 && (
                                <Line
                                    type="monotone"
                                    dataKey="p90_us"
                                    name="p90"
                                    stroke="#fbbf24"
                                    strokeWidth={2}
                                    dot={false}
                                    isAnimationActive={false}
                                />
                            )}
                            {showP99 && (
                                <Line
                                    type="monotone"
                                    dataKey="p99_us"
                                    name="p99"
                                    stroke="#fb7185"
                                    strokeWidth={2}
                                    dot={false}
                                    isAnimationActive={false}
                                />
                            )}
                        </LineChart>
                    </ResponsiveContainer>
                </div>
            </div>
        </div>
    );
}
