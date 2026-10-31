import type { Ns, TreeShape } from '@linux-cfs-eevdf-visualizer/engine';
import { hierarchy, tree as treeLayout } from 'd3-hierarchy';
import { fmtMs, taskColor } from '../config';
import { useWidth } from '../useWidth';

export interface TreeNode {
  id: number;
  vruntime: Ns;
  deadline?: Ns; // EEVDF
  minDeadline?: Ns; // EEVDF augmented value
}

interface Props {
  tree: TreeShape<TreeNode> | null;
  name: (id: number) => string;
  highlight: number | null; // id to ring
  highlightLabel: string;
  badges?: Record<number, string>; // e.g. CFS next/last buddy
  dimmed?: (id: number) => boolean; // e.g. EEVDF not eligible
}

const LEVEL = 74;
const R = 15;

// The run-queue red-black tree. NIL leaves are drawn as small black squares: they make the
// layout put a lone right child on the right, and they are the leaves black-height counts.
export function TreeView({ tree, name, highlight, highlightLabel, badges = {}, dimmed = () => false }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  if (!tree) return <div ref={ref} className="p-4 text-slate-500 dark:text-slate-400">Run queue tree is empty.</div>;

  type H = { node: TreeShape<TreeNode> | null };
  const root = hierarchy<H>({ node: tree }, (h) => (h.node ? [{ node: h.node.left }, { node: h.node.right }] : undefined));
  const real = root.descendants().filter((d) => d.data.node).length;
  const W = Math.max(width, real * 64);
  const H = root.height * LEVEL + 70;
  treeLayout<H>().size([W - 40, root.height * LEVEL])(root);

  return (
    <div ref={ref} className="min-w-0 overflow-x-auto">
      <p className="text-xs text-slate-500 dark:text-slate-400">Fill = node colour (red / black). Ring = task colour. Small squares = NIL leaves.</p>
      <svg width={W} height={H} role="img" aria-label={`Red-black tree with ${real} queued tasks`}>
        <g transform="translate(20, 24)">
          {root.links().map((l, i) => (
            <line key={i} x1={l.source.x} y1={l.source.y} x2={l.target.x} y2={l.target.y} className="stroke-slate-400" />
          ))}
          {root.descendants().map((d, i) => {
            const n = d.data.node;
            if (!n) return <rect key={i} x={d.x! - 4} y={d.y! - 4} width={8} height={8} className="fill-slate-900 stroke-slate-500" />;
            const v = n.value;
            const hl = v.id === highlight;
            return (
              <g key={i} transform={`translate(${d.x}, ${d.y})`} opacity={dimmed(v.id) ? 0.45 : 1}>
                {hl && <circle r={R + 6} fill="none" className="stroke-sky-500" strokeWidth={3} />}
                <circle r={R} fill={n.color === 'red' ? '#dc2626' : '#111827'} stroke={taskColor(v.id)} strokeWidth={3} strokeDasharray={dimmed(v.id) ? '3 3' : undefined} />
                <text textAnchor="middle" dy={4} className="fill-white text-[11px] font-semibold">{v.id}</text>
                <text textAnchor="middle" y={R + 13} className="fill-current text-[11px]">{name(v.id)}</text>
                <text textAnchor="middle" y={R + 25} className="fill-slate-500 dark:fill-slate-400 text-[10px]">v {fmtMs(v.vruntime)}</text>
                {v.deadline !== undefined && (
                  <text textAnchor="middle" y={R + 37} className="fill-slate-500 dark:fill-slate-400 text-[10px]">d {fmtMs(v.deadline)} · min {fmtMs(v.minDeadline!)}</text>
                )}
                {hl && <text textAnchor="middle" y={-R - 10} className="fill-sky-600 text-[11px] font-semibold">{highlightLabel}</text>}
                {badges[v.id] && <text x={R + 4} y={-R + 2} className="fill-amber-600 text-[10px] font-semibold">{badges[v.id]}</text>}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
