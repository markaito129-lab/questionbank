import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Pencil,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  AGE_GROUPS,
  OPTION_LETTERS,
  type AgeGroup,
  type Question,
  type QuestionStat,
} from '../types';
import { MathText } from './MathText';

interface TeachingFocusViewProps {
  questions: Question[];
  stats: QuestionStat[];
  isLoadingStats: boolean;
  onEditQuestion: (question: Question) => void;
  onResetStats: (questionIds: string[]) => Promise<void>;
}

type SortMode = 'mostWrong' | 'highestErrorRate' | 'mostSkipped';

interface EnrichedQuestionStat {
  question: Question;
  stat: QuestionStat;
  answeredCount: number;
  wrongRate: number;
  topWrongPickIndex: number | null;
  topWrongPickCount: number;
}

export function TeachingFocusView({
  questions,
  stats,
  isLoadingStats,
  onEditQuestion,
  onResetStats,
}: TeachingFocusViewProps) {
  const [divisionFilter, setDivisionFilter] = useState<'All' | AgeGroup>('All');
  const [sortMode, setSortMode] = useState<SortMode>('mostWrong');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [includeZeroWrong, setIncludeZeroWrong] = useState(false);

  const [confirmResetId, setConfirmResetId] = useState<string | null>(null);
  const [confirmResetScope, setConfirmResetScope] = useState(false);
  const [resetting, setResetting] = useState(false);

  const enrichedAll = useMemo(() => {
    const questionMap = new Map<string, Question>();
    questions.forEach((q) => questionMap.set(q.id, q));

    const items: EnrichedQuestionStat[] = [];
    for (const stat of stats) {
      const question = questionMap.get(stat.questionId);
      if (!question) continue;

      const answeredCount = stat.correctCount + stat.wrongCount;
      const wrongRate =
        answeredCount > 0 ? Math.round((stat.wrongCount / answeredCount) * 100) : 0;

      let topWrongPickIndex: number | null = null;
      let topWrongPickCount = 0;
      for (let i = 0; i < question.options.length; i++) {
        if (i === question.correctIndex) continue;
        const count = stat.pickCounts[i] || 0;
        if (count > topWrongPickCount) {
          topWrongPickCount = count;
          topWrongPickIndex = i;
        }
      }

      items.push({
        question,
        stat,
        answeredCount,
        wrongRate,
        topWrongPickIndex,
        topWrongPickCount,
      });
    }
    return items;
  }, [questions, stats]);

  const wrongByDivision = useMemo(() => {
    const counts: Record<AgeGroup, number> = {
      Beginners: 0,
      Primary: 0,
      Juniors: 0,
      Intermediate: 0,
      Seniors: 0,
      Open: 0,
    };
    enrichedAll.forEach((item) => {
      if (item.stat.wrongCount > 0) {
        counts[item.question.ageGroup] += 1;
      }
    });
    return counts;
  }, [enrichedAll]);

  const divisionScoped = useMemo(() => {
    return enrichedAll.filter((item) =>
      divisionFilter === 'All' ? true : item.question.ageGroup === divisionFilter
    );
  }, [divisionFilter, enrichedAll]);

  const topicBreakdown = useMemo(() => {
    const topicMap = new Map<
      string,
      { topic: string; wrong: number; answered: number; questionCount: number }
    >();

    for (const item of divisionScoped) {
      if (item.stat.wrongCount === 0) continue;
      const key = item.question.topic.trim() || 'General';
      const current = topicMap.get(key) || {
        topic: key,
        wrong: 0,
        answered: 0,
        questionCount: 0,
      };
      current.wrong += item.stat.wrongCount;
      current.answered += item.answeredCount;
      current.questionCount += 1;
      topicMap.set(key, current);
    }

    return Array.from(topicMap.values())
      .map((entry) => ({
        ...entry,
        errorRate:
          entry.answered > 0 ? Math.round((entry.wrong / entry.answered) * 100) : 0,
      }))
      .sort((a, b) => {
        if (b.wrong !== a.wrong) return b.wrong - a.wrong;
        return b.errorRate - a.errorRate;
      });
  }, [divisionScoped]);

  const filteredAndSorted = useMemo(() => {
    const qLower = searchTerm.trim().toLowerCase();

    return divisionScoped
      .filter((item) => (includeZeroWrong ? true : item.stat.wrongCount > 0))
      .filter((item) =>
        selectedTopic ? (item.question.topic.trim() || 'General') === selectedTopic : true
      )
      .filter((item) => {
        if (!qLower) return true;
        return (
          item.question.prompt.toLowerCase().includes(qLower) ||
          item.question.topic.toLowerCase().includes(qLower) ||
          item.question.options.some((opt) => opt.toLowerCase().includes(qLower))
        );
      })
      .sort((a, b) => {
        if (sortMode === 'highestErrorRate') {
          if (b.wrongRate !== a.wrongRate) return b.wrongRate - a.wrongRate;
          if (b.stat.wrongCount !== a.stat.wrongCount) {
            return b.stat.wrongCount - a.stat.wrongCount;
          }
          return b.stat.attemptCount - a.stat.attemptCount;
        }
        if (sortMode === 'mostSkipped') {
          if (b.stat.skippedCount !== a.stat.skippedCount) {
            return b.stat.skippedCount - a.stat.skippedCount;
          }
          return b.stat.wrongCount - a.stat.wrongCount;
        }
        // Default: mostWrong
        if (b.stat.wrongCount !== a.stat.wrongCount) {
          return b.stat.wrongCount - a.stat.wrongCount;
        }
        if (b.wrongRate !== a.wrongRate) return b.wrongRate - a.wrongRate;
        return b.stat.skippedCount - a.stat.skippedCount;
      });
  }, [divisionScoped, includeZeroWrong, searchTerm, selectedTopic, sortMode]);

  const kpiSummary = useMemo(() => {
    const missedQuestions = divisionScoped.filter((item) => item.stat.wrongCount > 0);
    const totalWrong = missedQuestions.reduce(
      (sum, item) => sum + item.stat.wrongCount,
      0
    );
    const highestMissRate = missedQuestions.reduce(
      (max, item) => Math.max(max, item.wrongRate),
      0
    );
    const topTopic = topicBreakdown[0] || null;
    return {
      missedCount: missedQuestions.length,
      totalTracked: divisionScoped.length,
      totalWrong,
      highestMissRate,
      topTopic,
    };
  }, [divisionScoped, topicBreakdown]);

  const handleConfirmSingleReset = async (questionId: string) => {
    setResetting(true);
    try {
      await onResetStats([questionId]);
      setConfirmResetId(null);
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmScopeReset = async () => {
    const ids = divisionScoped.map((item) => item.question.id);
    if (ids.length === 0) return;
    setResetting(true);
    try {
      await onResetStats(ids);
      setConfirmResetScope(false);
    } finally {
      setResetting(false);
    }
  };

  const maxTopicWrong = topicBreakdown[0]?.wrong || 1;

  return (
    <div className="space-y-6">
      {/* Division Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter teaching focus by division"
          className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={divisionFilter === 'All'}
            onClick={() => {
              setDivisionFilter('All');
              setSelectedTopic(null);
              setConfirmResetScope(false);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              divisionFilter === 'All'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Divisions ({enrichedAll.filter((i) => i.stat.wrongCount > 0).length})
          </button>
          {AGE_GROUPS.map((group) => {
            const active = divisionFilter === group;
            return (
              <button
                key={group}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setDivisionFilter(group);
                  setSelectedTopic(null);
                  setConfirmResetScope(false);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {group}{' '}
                <span className="font-mono tabular-nums text-slate-500">
                  ({wrongByDivision[group]})
                </span>
              </button>
            );
          })}
        </div>

        {divisionScoped.length > 0 && (
          <div className="flex items-center gap-2">
            {confirmResetScope ? (
              <>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleConfirmScopeReset()}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {resetting
                    ? 'Resetting...'
                    : `Confirm Reset (${divisionScoped.length} tracked)`}
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setConfirmResetScope(false)}
                  className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetScope(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset {divisionFilter === 'All' ? 'All' : divisionFilter} Stats
              </button>
            )}
          </div>
        )}
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Questions Missed</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {kpiSummary.missedCount}
            <span className="text-xs font-normal text-slate-500 ml-1.5">
              / {kpiSummary.totalTracked} tracked
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Total Wrong Answers</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-red-700">
            {kpiSummary.totalWrong}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Top Teaching Topic</p>
          <p className="text-base font-bold text-slate-900 truncate pt-1">
            {kpiSummary.topTopic ? kpiSummary.topTopic.topic : '—'}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {kpiSummary.topTopic
              ? `${kpiSummary.topTopic.wrong} wrong · ${kpiSummary.topTopic.errorRate}% error`
              : 'No missed topics yet'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Peak Question Error Rate</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700">
            {kpiSummary.missedCount > 0 ? `${kpiSummary.highestMissRate}%` : '0%'}
          </p>
        </div>
      </div>

      {/* Topic Struggle Breakdown */}
      {topicBreakdown.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-700" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900">
                Topics Most Missed by Students
              </h2>
            </div>
            {selectedTopic && (
              <button
                type="button"
                onClick={() => setSelectedTopic(null)}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                Show all topics
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {topicBreakdown.slice(0, 6).map((item) => {
              const isSelected = selectedTopic === item.topic;
              const widthPct = Math.max(8, Math.round((item.wrong / maxTopicWrong) * 100));
              return (
                <button
                  key={item.topic}
                  type="button"
                  onClick={() =>
                    setSelectedTopic((prev) => (prev === item.topic ? null : item.topic))
                  }
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-2 ${
                    isSelected
                      ? 'bg-blue-50/70 border-blue-600'
                      : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {item.topic}
                    </span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-red-700 shrink-0">
                      {item.wrong} wrong ({item.errorRate}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-red-600 rounded-full"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Ranked Most-Incorrectly-Answered Questions */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Most Missed Questions ({filteredAndSorted.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ranked by student errors across completed attempts so you can prioritize classroom review.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-56">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter missed questions..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
              />
            </div>

            <select
              aria-label="Sort missed questions"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
            >
              <option value="mostWrong">Sort: Most Wrong Answers</option>
              <option value="highestErrorRate">Sort: Highest Error Rate %</option>
              <option value="mostSkipped">Sort: Most Skipped</option>
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeZeroWrong}
                onChange={(e) => setIncludeZeroWrong(e.target.checked)}
                className="accent-blue-700 cursor-pointer"
              />
              Show 0-error questions
            </label>
          </div>
        </div>

        {isLoadingStats ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Loading question analytics...
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <AlertTriangle className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-700">
              {divisionScoped.length === 0
                ? 'No quiz analytics recorded yet.'
                : 'No questions match the current filter.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              As signed-in students finish timed quizzes, every wrong, skipped, and correct response updates automatically here to guide your next lesson.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredAndSorted.map((item, rankIdx) => {
              const {
                question: q,
                stat,
                wrongRate,
                topWrongPickIndex,
                topWrongPickCount,
              } = item;
              const wrongBarPct =
                stat.attemptCount > 0
                  ? Math.round((stat.wrongCount / stat.attemptCount) * 100)
                  : 0;
              const skippedBarPct =
                stat.attemptCount > 0
                  ? Math.round((stat.skippedCount / stat.attemptCount) * 100)
                  : 0;
              const correctBarPct = Math.max(0, 100 - wrongBarPct - skippedBarPct);

              return (
                <div key={q.id} className="p-5 space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono tabular-nums font-bold text-slate-900">
                          #{rankIdx + 1}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700">{q.ageGroup}</span>
                        <span aria-hidden="true">·</span>
                        <span>{q.topic}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {stat.attemptCount} attempt{stat.attemptCount === 1 ? '' : 's'}
                        </span>
                      </div>

                      <p className="text-sm font-semibold text-slate-900 leading-snug">
                        <MathText text={q.prompt} />
                      </p>
                    </div>

                    <div className="sm:text-right shrink-0 space-y-1">
                      <div className="text-sm font-bold font-mono tabular-nums text-red-700">
                        {stat.wrongCount} wrong · {wrongRate}% error rate
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        {stat.correctCount} correct · {stat.skippedCount} skipped
                      </div>
                      <div
                        className="h-1.5 w-36 sm:ml-auto bg-slate-100 rounded-full overflow-hidden flex"
                        title={`${stat.wrongCount} wrong, ${stat.skippedCount} skipped, ${stat.correctCount} correct`}
                      >
                        <div
                          className="bg-red-600 h-full"
                          style={{ width: `${wrongBarPct}%` }}
                        />
                        <div
                          className="bg-slate-300 h-full"
                          style={{ width: `${skippedBarPct}%` }}
                        />
                        <div
                          className="bg-emerald-600 h-full"
                          style={{ width: `${correctBarPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {q.imageUrl && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2 inline-block max-w-full">
                      <img
                        src={q.imageUrl}
                        alt={`Question figure for rank ${rankIdx + 1}`}
                        referrerPolicy="no-referrer"
                        className="max-h-36 w-auto max-w-full object-contain rounded"
                      />
                    </div>
                  )}

                  {topWrongPickIndex !== null && topWrongPickCount > 0 && (
                    <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      <strong>Common misconception:</strong> Choice{' '}
                      <span className="font-mono font-semibold">
                        {OPTION_LETTERS[topWrongPickIndex]}
                      </span>{' '}
                      (<MathText text={q.options[topWrongPickIndex]} />) was selected incorrectly{' '}
                      <span className="font-mono tabular-nums font-semibold">
                        {topWrongPickCount}
                      </span>{' '}
                      time{topWrongPickCount === 1 ? '' : 's'}.
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {q.options.map((opt, optIdx) => {
                      const isCorrect = optIdx === q.correctIndex;
                      const isTopTrap =
                        !isCorrect &&
                        topWrongPickIndex === optIdx &&
                        topWrongPickCount > 0;
                      const picks = stat.pickCounts[optIdx] || 0;

                      return (
                        <div
                          key={optIdx}
                          className={`px-3 py-1.5 rounded-md border flex items-center justify-between gap-2 ${
                            isCorrect
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
                              : isTopTrap
                                ? 'bg-red-50/70 border-red-200 text-red-900'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="font-mono mr-1.5">
                              {OPTION_LETTERS[optIdx]}.
                            </span>
                            <MathText text={opt} />
                          </span>
                          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[11px] shrink-0">
                            <span>{picks}</span>
                            {isCorrect && (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-700"
                                aria-label="Correct answer"
                              />
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="text-xs text-slate-500 min-w-0 flex-1">
                      {q.explanation ? (
                        <span>
                          Note: <MathText text={q.explanation} />
                        </span>
                      ) : (
                        <span>No solution note added yet.</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onEditQuestion(q)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:text-blue-700 hover:border-blue-200 hover:bg-blue-50 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        Edit Question
                      </button>

                      {confirmResetId === q.id ? (
                        <>
                          <button
                            type="button"
                            disabled={resetting}
                            onClick={() => void handleConfirmSingleReset(q.id)}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 rounded hover:bg-red-700 cursor-pointer"
                          >
                            {resetting ? 'Resetting...' : 'Confirm Reset'}
                          </button>
                          <button
                            type="button"
                            disabled={resetting}
                            onClick={() => setConfirmResetId(null)}
                            className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmResetId(q.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          Reset Stats
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
