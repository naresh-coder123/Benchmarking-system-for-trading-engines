'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import RunAnalyticsCharts, { TelemetryPoint } from '@/app/components/RunAnalyticsCharts';
import '../../globals.css';

interface RunSummaryStats {
    sample_count: number;
    peak_tps: number;
    avg_tps: number;
    min_p50_us: number;
    avg_p50_us: number;
    avg_p90_us: number;
    avg_p99_us: number;
    max_p99_us: number;
    duration_sec: number;
}

interface SubmissionDetail {
    run_id: string;
    team_id: string;
    image: string;
    status: string;
    correctness: string;
    final_score: number;
    final_tps: number;
    p99_us: number;
    error_msg?: string | null;
    created_at: string;
    updated_at: string;
    summary: RunSummaryStats;
}

interface RawMetricRow {
    time: string;
    tps: number;
    p50_us: number;
    p90_us: number;
    p99_us: number;
}

const ACTIVE_STATUSES = new Set(['PENDING', 'SPAWNING_SANDBOX', 'VALIDATING', 'STRESS_TESTING', 'RUNNING']);

export default function SubmissionDetailPage() {
    const params = useParams<{ id: string }>();
    const runId = params?.id;
    const { token, isAuthenticated, isLoading: authLoading } = useAuth();

    const [detail, setDetail] = useState<SubmissionDetail | null>(null);
    const [series, setSeries] = useState<TelemetryPoint[]>([]);
    const [loading, setLoading] = useState(true);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [showRawTable, setShowRawTable] = useState(false);
    const [isLiveConnected, setIsLiveConnected] = useState(false);

    const wsRef = useRef<WebSocket | null>(null);

    const normalizeSeries = (rows: RawMetricRow[]): TelemetryPoint[] => {
        if (!Array.isArray(rows) || rows.length === 0) return [];
        const baseMs = new Date(rows[0].time).getTime();
        return rows.map((r) => {
            const elapsedSec = Math.max(0, Math.round((new Date(r.time).getTime() - baseMs) / 1000));
            return {
                time: r.time,
                elapsedSec,
                label: `${elapsedSec}s`,
                tps: Number(r.tps) || 0,
                p50_us: Number(r.p50_us) || 0,
                p90_us: Number(r.p90_us) || 0,
                p99_us: Number(r.p99_us) || 0,
            };
        });
    };

    const fetchRunAnalytics = useCallback(async () => {
        if (!token || !runId) return;
        setLoading(true);
        setErrorMsg(null);

        try {
            const headers = { Authorization: `Bearer ${token}` };
            const [detailRes, metricsRes] = await Promise.all([
                fetch(`http://localhost:8080/api/submissions/${encodeURIComponent(runId)}`, {
                    headers,
                    cache: 'no-store',
                }),
                fetch(`http://localhost:8080/api/submissions/${encodeURIComponent(runId)}/metrics`, {
                    headers,
                    cache: 'no-store',
                }),
            ]);

            if (!detailRes.ok) {
                const text = await detailRes.text();
                throw new Error(text || `Failed to load run ${runId} (HTTP ${detailRes.status})`);
            }

            const detailJson: SubmissionDetail = await detailRes.json();
            setDetail(detailJson);

            if (metricsRes.ok) {
                const rawRows: RawMetricRow[] = await metricsRes.json();
                setSeries(normalizeSeries(rawRows));
            }
        } catch (err: any) {
            setErrorMsg(err.message || 'Unable to load submission analytics.');
        } finally {
            setLoading(false);
        }
    }, [token, runId]);

    useEffect(() => {
        if (token && runId) {
            fetchRunAnalytics();
        } else if (!authLoading) {
            setLoading(false);
        }
    }, [token, runId, authLoading, fetchRunAnalytics]);

    // Attach to live WebSocket stream if the run is currently in progress
    useEffect(() => {
        if (!detail || !runId || !ACTIVE_STATUSES.has(detail.status.toUpperCase())) {
            return;
        }

        const ws = new WebSocket('ws://localhost:8080/ws/metrics');
        wsRef.current = ws;

        ws.onopen = () => setIsLiveConnected(true);
        ws.onclose = () => setIsLiveConnected(false);
        ws.onerror = () => ws.close();

        ws.onmessage = (event) => {
            try {
                const msg = JSON.parse(event.data);
                if (msg.run_id !== runId) return;

                const nowIso = new Date().toISOString();
                setSeries((prev) => {
                    const baseMs = prev.length > 0 ? new Date(prev[0].time).getTime() : Date.now();
                    const elapsedSec = Math.max(0, Math.round((Date.now() - baseMs) / 1000));
                    const nextPt: TelemetryPoint = {
                        time: nowIso,
                        elapsedSec,
                        label: `${elapsedSec}s`,
                        tps: Number(msg.tps) || 0,
                        p50_us: Number(msg.p50_us) || 0,
                        p90_us: Number(msg.p90_us) || 0,
                        p99_us: Number(msg.p99_us) || 0,
                    };
                    return [...prev, nextPt];
                });
            } catch {
                // Ignore malformed packets
            }
        };

        return () => {
            ws.close();
            wsRef.current = null;
        };
    }, [detail?.status, runId]);

    const exportCSV = () => {
        if (series.length === 0) return;
        const header = 'elapsed_sec,timestamp,tps,p50_us,p90_us,p99_us\n';
        const rows = series
            .map((p) => `${p.elapsedSec},${p.time},${p.tps.toFixed(2)},${p.p50_us.toFixed(2)},${p.p90_us.toFixed(2)},${p.p99_us.toFixed(2)}`)
            .join('\n');
        const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${runId}-telemetry.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const exportJSON = () => {
        if (!detail) return;
        const blob = new Blob([JSON.stringify({ run: detail, timeseries: series }, null, 2)], {
            type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${runId}-analytics.json`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const getStatusBadge = (status: string) => {
        switch (status.toUpperCase()) {
            case 'COMPLETED':
                return (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono font-semibold bg-emerald-950/60 text-emerald-400 border border-emerald-800/60">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        COMPLETED
                    </span>
                );
            case 'FAILED':
                return (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono font-semibold bg-rose-950/60 text-rose-400 border border-rose-800/60">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                        FAILED
                    </span>
                );
            default:
                return (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono font-semibold bg-blue-950/60 text-blue-400 border border-blue-800/60">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-ping" />
                        {status}
                    </span>
                );
        }
    };

    if (authLoading || loading) {
        return (
            <div className="min-h-[70vh] flex items-center justify-center text-sm font-mono text-[#94a3b8]">
                Loading run analytics...
            </div>
        );
    }

    if (!isAuthenticated) {
        return (
            <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center">
                <h2 className="text-xl font-bold text-white mb-2">Authentication Required</h2>
                <p className="text-sm text-[#94a3b8] mb-6">Sign in to view detailed submission analytics.</p>
                <Link
                    href="/login"
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-md text-xs font-mono font-semibold"
                >
                    Sign In
                </Link>
            </div>
        );
    }

    if (errorMsg || !detail) {
        return (
            <div className="min-h-screen p-8 max-w-5xl mx-auto">
                <Link
                    href="/submissions"
                    className="inline-flex items-center gap-1.5 text-xs font-mono text-[#94a3b8] hover:text-white mb-6"
                >
                    &larr; Back to Submission History
                </Link>
                <div className="p-6 rounded-lg bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-mono">
                    {errorMsg || 'Submission not found.'}
                </div>
            </div>
        );
    }

    const wallDurationSec = Math.max(
        detail.summary?.duration_sec || 0,
        Math.round((new Date(detail.updated_at).getTime() - new Date(detail.created_at).getTime()) / 1000)
    );

    return (
        <div className="min-h-screen p-8 max-w-7xl mx-auto space-y-6">
            {/* Top Breadcrumb & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <Link
                    href="/submissions"
                    className="inline-flex items-center gap-1.5 text-xs font-mono text-[#94a3b8] hover:text-white transition-colors"
                >
                    &larr; Back to Submission History
                </Link>

                <div className="flex items-center gap-2 font-mono text-xs">
                    {isLiveConnected && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-950/50 border border-emerald-800/50 text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                            LIVE STREAM
                        </span>
                    )}
                    <button
                        onClick={fetchRunAnalytics}
                        className="px-3 py-1.5 rounded bg-[#12151c] hover:bg-[#181c25] border border-[#262d3d] text-slate-300 transition-colors"
                    >
                        Refresh
                    </button>
                    <button
                        onClick={exportCSV}
                        disabled={series.length === 0}
                        className="px-3 py-1.5 rounded bg-[#12151c] hover:bg-[#181c25] border border-[#262d3d] text-slate-300 transition-colors disabled:opacity-40"
                    >
                        Export CSV
                    </button>
                    <button
                        onClick={exportJSON}
                        className="px-3 py-1.5 rounded bg-[#12151c] hover:bg-[#181c25] border border-[#262d3d] text-slate-300 transition-colors"
                    >
                        Export JSON
                    </button>
                </div>
            </div>

            {/* Header Card */}
            <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-6 shadow-xl">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="text-2xl font-bold font-mono tracking-tight text-white">
                                {detail.run_id}
                            </h1>
                            {getStatusBadge(detail.status)}
                            <span
                                className={`px-2.5 py-1 rounded text-xs font-mono font-bold border ${
                                    detail.correctness === 'PASS'
                                        ? 'bg-emerald-950/40 text-emerald-400 border-emerald-800/50'
                                        : detail.correctness === 'FAIL'
                                        ? 'bg-rose-950/40 text-rose-400 border-rose-800/50'
                                        : 'bg-slate-900 text-slate-400 border-[#262d3d]'
                                }`}
                            >
                                VALIDATOR: {detail.correctness}
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-4 mt-3 text-xs font-mono text-[#94a3b8]">
                            <span>
                                Team: <strong className="text-[#38bdf8]">{detail.team_id}</strong>
                            </span>
                            <span className="text-[#262d3d]">•</span>
                            <span>
                                Image: <strong className="text-slate-200">{detail.image}</strong>
                            </span>
                            <span className="text-[#262d3d]">•</span>
                            <span>
                                Submitted:{' '}
                                <strong className="text-slate-200">
                                    {new Date(detail.created_at).toLocaleString()}
                                </strong>
                            </span>
                            <span className="text-[#262d3d]">•</span>
                            <span>
                                Duration: <strong className="text-slate-200">{wallDurationSec}s</strong>
                            </span>
                        </div>
                    </div>
                </div>

                {detail.status.toUpperCase() === 'FAILED' && detail.error_msg && (
                    <div className="mt-4 p-3.5 rounded bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs font-mono">
                        <span className="font-bold uppercase mr-2">Failure Reason:</span>
                        {detail.error_msg}
                    </div>
                )}
            </div>

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-5">
                    <span className="text-xs font-mono uppercase text-[#94a3b8]">Unified Score</span>
                    <div className="text-3xl font-mono font-bold mt-2 text-[#38bdf8]">
                        {detail.final_score > 0
                            ? detail.final_score.toLocaleString(undefined, { maximumFractionDigits: 2 })
                            : '—'}
                    </div>
                    <div className="text-[11px] font-mono text-[#94a3b8] mt-1">
                        TPS / p99 (ms)
                    </div>
                </div>

                <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-5">
                    <span className="text-xs font-mono uppercase text-[#94a3b8]">Throughput</span>
                    <div className="text-3xl font-mono font-bold mt-2 text-white">
                        {detail.final_tps > 0
                            ? detail.final_tps.toLocaleString(undefined, { maximumFractionDigits: 0 })
                            : detail.summary.avg_tps > 0
                            ? detail.summary.avg_tps.toLocaleString(undefined, { maximumFractionDigits: 0 })
                            : '—'}
                        <span className="text-xs font-normal text-[#94a3b8] ml-1.5">TPS</span>
                    </div>
                    <div className="text-[11px] font-mono text-[#94a3b8] mt-1">
                        Peak: <span className="text-blue-400">{Math.round(detail.summary.peak_tps).toLocaleString()}</span> · Avg:{' '}
                        <span className="text-slate-300">{Math.round(detail.summary.avg_tps).toLocaleString()}</span>
                    </div>
                </div>

                <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-5">
                    <span className="text-xs font-mono uppercase text-[#94a3b8]">p99 Tail Latency</span>
                    <div className="text-3xl font-mono font-bold mt-2 text-rose-400">
                        {detail.p99_us > 0 ? detail.p99_us.toLocaleString() : '—'}
                        <span className="text-xs font-normal text-[#94a3b8] ml-1.5">µs</span>
                    </div>
                    <div className="text-[11px] font-mono text-[#94a3b8] mt-1">
                        Max Spike: <span className="text-rose-300">{detail.summary.max_p99_us.toFixed(1)} µs</span> · Avg:{' '}
                        <span className="text-slate-300">{detail.summary.avg_p99_us.toFixed(1)} µs</span>
                    </div>
                </div>

                <div className="bg-[#12151c] border border-[#262d3d] rounded-lg p-5">
                    <span className="text-xs font-mono uppercase text-[#94a3b8]">Avg Median & p90</span>
                    <div className="flex items-baseline gap-3 mt-2 font-mono">
                        <div>
                            <span className="text-xs text-[#94a3b8]">p50: </span>
                            <span className="text-xl font-bold text-emerald-400">
                                {detail.summary.avg_p50_us.toFixed(1)} µs
                            </span>
                        </div>
                        <span className="text-[#262d3d]">|</span>
                        <div>
                            <span className="text-xs text-[#94a3b8]">p90: </span>
                            <span className="text-xl font-bold text-amber-400">
                                {detail.summary.avg_p90_us.toFixed(1)} µs
                            </span>
                        </div>
                    </div>
                    <div className="text-[11px] font-mono text-[#94a3b8] mt-1">
                        Best p50: <span className="text-emerald-300">{detail.summary.min_p50_us.toFixed(1)} µs</span>
                    </div>
                </div>
            </div>

            {/* Recharts Interactive Graphs */}
            <RunAnalyticsCharts data={series} />

            {/* Collapsible Raw Time-Series Table */}
            {series.length > 0 && (
                <div className="bg-[#12151c] border border-[#262d3d] rounded-lg overflow-hidden shadow-xl">
                    <button
                        type="button"
                        onClick={() => setShowRawTable((v) => !v)}
                        className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-[#181c25]/60 transition-colors"
                    >
                        <div>
                            <span className="text-sm font-mono uppercase tracking-wider text-white">
                                Per-Second Telemetry Breakdown
                            </span>
                            <span className="ml-3 text-xs font-mono text-[#94a3b8]">
                                ({series.length} rows)
                            </span>
                        </div>
                        <span className="text-xs font-mono text-blue-400">
                            {showRawTable ? 'Hide Table ▲' : 'Show Table ▼'}
                        </span>
                    </button>

                    {showRawTable && (
                        <div className="overflow-x-auto border-t border-[#262d3d]">
                            <table className="w-full text-left border-collapse text-xs font-mono">
                                <thead>
                                    <tr className="bg-[#090a0f]/60 text-[#94a3b8] border-b border-[#262d3d]">
                                        <th className="py-3 px-4">Elapsed</th>
                                        <th className="py-3 px-4">Timestamp</th>
                                        <th className="py-3 px-4 text-right">TPS</th>
                                        <th className="py-3 px-4 text-right">p50 (µs)</th>
                                        <th className="py-3 px-4 text-right">p90 (µs)</th>
                                        <th className="py-3 px-4 text-right">p99 (µs)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[#262d3d]/60">
                                    {series.map((pt, idx) => (
                                        <tr key={idx} className="hover:bg-[#181c25]/40">
                                            <td className="py-2.5 px-4 text-blue-400 font-semibold">{pt.label}</td>
                                            <td className="py-2.5 px-4 text-[#94a3b8]">
                                                {new Date(pt.time).toLocaleTimeString()}
                                            </td>
                                            <td className="py-2.5 px-4 text-right text-white">
                                                {pt.tps.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                                            </td>
                                            <td className="py-2.5 px-4 text-right text-emerald-400">
                                                {pt.p50_us.toFixed(1)}
                                            </td>
                                            <td className="py-2.5 px-4 text-right text-amber-400">
                                                {pt.p90_us.toFixed(1)}
                                            </td>
                                            <td className="py-2.5 px-4 text-right text-rose-400">
                                                {pt.p99_us.toFixed(1)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
