"""Summarize measured JSONL requests. Does not run or simulate any model."""
import collections
import json
import math
import sys
import unicodedata


def normalize(text):
    return ''.join(c for c in unicodedata.normalize('NFKC', text).lower()
                   if not c.isspace() and not unicodedata.category(c).startswith('P'))


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        nxt = [i]
        for j, y in enumerate(b, 1):
            nxt.append(min(nxt[-1] + 1, row[j] + 1, row[j-1] + (x != y)))
        row = nxt
    return row[-1]


def quantile(values, q):
    if not values:
        return None
    values = sorted(values)
    pos = (len(values) - 1) * q
    lo = math.floor(pos)
    hi = math.ceil(pos)
    return round(values[lo] + (values[hi] - values[lo]) * (pos - lo), 2)


def numeric_summary(values, eligible):
    valid = [x for x in values if isinstance(x, (float, int)) and not isinstance(x, bool)
             and math.isfinite(x) and x >= 0]
    return {'n': len(valid), 'missing_or_invalid': eligible-len(valid),
            'p50': quantile(valid, .5), 'p95': quantile(valid, .95)}


def summarize(rows):
    groups = collections.defaultdict(list)
    for row in rows:
        if row.get('status') not in {'ok', 'error', 'timeout', 'cancelled'}:
            raise ValueError('status must be ok/error/timeout/cancelled')
        groups[row['condition']].append(row)
    out = {}
    for name, group in groups.items():
        ok = [r for r in group if r['status'] == 'ok']
        result = {'requests': len(group), 'status_counts': dict(collections.Counter(r['status'] for r in group)),
                  'failure_rate': 1 - len(ok) / len(group),
                  'error_timeout_rate': sum(r['status'] in {'error', 'timeout'} for r in group) / len(group),
                  'cancellation_rate': sum(r['status'] == 'cancelled' for r in group) / len(group)}
        for key in ['first_text_ms', 'e2e_first_audio_ms', 'asr_ms', 'tts_first_chunk_ms',
                    'buffer_underruns', 'max_playback_gap_ms']:
            result[key] = numeric_summary([r.get(key) for r in ok], len(ok))
        first_audio_rows = [r for r in group if r.get('status') in {'ok', 'cancelled'}
                            and isinstance(r.get('e2e_first_audio_ms'), (float, int))]
        result['latency_breakdown'] = {
            key: numeric_summary([(r.get('latency_breakdown') or {}).get('segments_ms', {}).get(key)
                                  for r in first_audio_rows], len(first_audio_rows))
            for key in ('asr', 'llm', 'tts', 'buffer')
        }
        complete = []
        for row in first_audio_rows:
            breakdown = row.get('latency_breakdown') or {}
            segments = breakdown.get('segments_ms') or {}
            values = [segments.get(key) for key in ('asr', 'llm', 'tts', 'buffer')]
            ttfa = breakdown.get('ttfa_ms')
            if isinstance(ttfa, (float, int)) and math.isfinite(ttfa) and all(
                    isinstance(x, (float, int)) and not isinstance(x, bool)
                    and math.isfinite(x) and x >= 0 for x in values):
                if math.isclose(sum(values), ttfa, abs_tol=0.001):
                    complete.append(values)
        means = {key: round(sum(row[i] for row in complete)/len(complete), 2)
                 for i, key in enumerate(('asr', 'llm', 'tts', 'buffer'))} if complete else None
        result['latency_stackable_mean_ms'] = {'n': len(complete), 'segments': means,
                                               'ttfa': round(sum(means.values()), 2) if means else None}
        cancelled = [r for r in group if r['status'] == 'cancelled']
        result['cancellation_waste'] = {}
        for key in ('canceled_llm_tokens', 'canceled_llm_chars', 'canceled_tts_audio_ms'):
            summary = numeric_summary([r.get(key) for r in cancelled], len(cancelled))
            values = [r[key] for r in cancelled if isinstance(r.get(key), (float, int))
                      and not isinstance(r[key], bool) and math.isfinite(r[key]) and r[key] >= 0]
            result['cancellation_waste'][key] = {**summary, 'sum_known': round(sum(values), 2) if values else None}
        scored = [r['task_success'] for r in group if isinstance(r.get('task_success'), bool)]
        result['task_success'] = {'scored': len(scored), 'unscored': len(group)-len(scored),
                                  'rate_scored_only': sum(scored)/len(scored) if scored else None}
        edits = chars = samples = 0
        for row in ok:
            if isinstance(row.get('reference'), str) and isinstance(row.get('transcript'), str):
                ref = normalize(row['reference'])
                if ref:
                    edits += distance(ref, normalize(row['transcript']))
                    chars += len(ref)
                    samples += 1
        result['asr_micro_cer'] = {'n': samples, 'reference_chars': chars,
                                   'rate': edits/chars if chars else None}
        out[name] = result
    return out


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python3 benchmark_summary.py measured-runs.jsonl')
    with open(sys.argv[1], encoding='utf8') as source:
        rows = [json.loads(line) for line in source if line.strip()]
    print(json.dumps(summarize(rows), ensure_ascii=False, indent=2))
