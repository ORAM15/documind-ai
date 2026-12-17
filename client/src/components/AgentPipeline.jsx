import { Link } from 'react-router-dom';
import {
  Network,
  FileSearch,
  Search,
  Globe,
  MessageSquare,
  AlignLeft,
  HelpCircle,
  BookOpenCheck,
  ShieldCheck,
  GraduationCap,
  Telescope,
  Workflow,
  ArrowRight,
} from 'lucide-react';

/**
 * Animated visual of DocuMind's 9-agent pipeline + the 4 automation
 * workflows. Pure CSS animation (pulsing nodes, a dot of light travelling
 * along each connector, staggered entrance) — no extra dependencies and
 * nothing to slow first load. Shown at the top of the Dashboard so the
 * agentic-AI + automation story is the first thing an examiner sees.
 */

const AGENTS = [
  { name: 'Orchestrator', label: 'Plans the work', icon: Network },
  { name: 'Document Analysis', label: 'Reads your PDF', icon: FileSearch },
  { name: 'Retrieval', label: 'Finds the right pages', icon: Search },
  { name: 'Research', label: 'Checks outside sources', icon: Globe },
  { name: 'Answer Generation', label: 'Writes the answer', icon: MessageSquare },
  { name: 'Summarisation', label: 'Boils it down', icon: AlignLeft },
  { name: 'Question Generation', label: 'Makes quiz & cards', icon: HelpCircle },
  { name: 'Report', label: 'Builds the report', icon: BookOpenCheck },
  { name: 'Verification', label: 'Checks the evidence', icon: ShieldCheck },
];

const WORKFLOWS = [
  {
    name: 'Exam Prep',
    label: 'Summary, quiz and flashcards in one run',
    icon: GraduationCap,
  },
  {
    name: 'Research Brief',
    label: 'A cited report from your document',
    icon: FileSearch,
  },
  {
    name: 'Compliance Review',
    label: 'Facts, figures and gaps, checked',
    icon: ShieldCheck,
  },
  {
    name: 'Deep Dive',
    label: 'Answers to the big questions inside',
    icon: Telescope,
  },
];

export default function AgentPipeline() {
  return (
    <section className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 sm:p-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-zinc-900 dark:text-white flex items-center gap-2">
          <span className="live-dot w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
          9 AI agents, one team
        </h2>
        <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-red-500/10 text-red-600 dark:text-red-400">
          Agentic AI + Automation
        </span>
      </div>
      <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1.5">
        Each request gets its own plan — the agents it needs run in order and check the
        evidence before answering.
      </p>

      {/* Pipeline: scrolls sideways on phones, fits across on desktop. */}
      <div className="mt-5 -mx-5 px-5 sm:mx-0 sm:px-0 overflow-x-auto pb-2">
        <ol className="flex items-start min-w-[860px] lg:min-w-0">
          {AGENTS.map((agent, i) => {
            const Icon = agent.icon;
            return (
              <li key={agent.name} className="flex items-start flex-1 last:flex-none">
                <div
                  className="agent-node flex flex-col items-center text-center w-[88px] shrink-0"
                  style={{ animationDelay: `${i * 0.09}s` }}
                >
                  <div className="agent-icon w-11 h-11 rounded-2xl bg-gradient-to-br from-red-600 via-rose-600 to-black text-white flex items-center justify-center shadow-md shadow-red-600/30">
                    <Icon className="w-5 h-5" />
                  </div>
                  <p className="mt-2 text-[11px] font-semibold leading-tight text-zinc-800 dark:text-zinc-100">
                    {agent.name}
                  </p>
                  <p className="mt-0.5 text-[10px] leading-tight text-zinc-500 dark:text-zinc-400">
                    {agent.label}
                  </p>
                </div>
                {i < AGENTS.length - 1 && (
                  <div
                    className="agent-connector flex-1 min-w-[14px] mt-[22px]"
                    style={{ '--flow-delay': `${i * 0.2}s` }}
                    aria-hidden="true"
                  />
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* The 4 one-click automation workflows. */}
      <div className="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800">
        <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
          <Workflow className="w-3.5 h-3.5 text-red-500" />
          One-click automation workflows
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3 stagger">
          {WORKFLOWS.map((workflow) => {
            const Icon = workflow.icon;
            return (
              <Link
                key={workflow.name}
                to="/automation"
                className="card-hover group rounded-xl border border-zinc-200 dark:border-zinc-800 hover:border-red-400 dark:hover:border-red-500 p-3.5 bg-zinc-50/60 dark:bg-zinc-900/50"
              >
                <p className="flex items-center justify-between gap-2 text-sm font-semibold text-zinc-900 dark:text-white">
                  <span className="flex items-center gap-2">
                    <Icon className="w-4 h-4 text-red-500 shrink-0" />
                    {workflow.name}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-400 group-hover:text-red-500 group-hover:translate-x-0.5 transition-all shrink-0" />
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-snug">
                  {workflow.label}
                </p>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
