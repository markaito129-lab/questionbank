import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  Link2,
  Pencil,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AGE_GROUPS,
  AGE_GROUP_META,
  MAX_QUESTION_OPTIONS,
  OPTION_LETTERS,
  type AgeGroup,
  type NewQuestionInput,
  type Question,
  type QuestionStat,
} from '../types';
import {
  createQuestion,
  createQuestionsBatch,
  deleteQuestion,
  deleteQuestionsBatch,
  findDuplicateQuestions,
  getQuestionDuplicateKey,
  resetQuestionStats,
  seedStarterQuestions,
  subscribeQuestionStats,
  updateQuestion,
} from '../services/quizService';
import {
  downloadExcelTemplate,
  fileToBase64,
  parseSpreadsheetFile,
} from '../utils/importParsers';
import {
  isImageFile,
  isValidQuestionImageUrl,
  processQuestionImageFile,
} from '../utils/imageUpload';
import { hasMathMarkup, MathText } from './MathText';
import { TeachingFocusView } from './TeachingFocusView';

interface AdminConsoleProps {
  user: User | null;
  isAdmin: boolean;
  isCheckingAdmin: boolean;
  questions: Question[];
  onSignIn: () => void;
}

interface StagedQuestion extends NewQuestionInput {
  tempId: string;
  selected: boolean;
}

export function AdminConsole({
  user,
  isAdmin,
  isCheckingAdmin,
  questions,
  onSignIn,
}: AdminConsoleProps) {
  const [adminSection, setAdminSection] = useState<'bank' | 'focus'>('bank');
  const [selectedGroup, setSelectedGroup] = useState<AgeGroup>('Beginners');
  const [entryMode, setEntryMode] = useState<'single' | 'import'>('single');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [questionStats, setQuestionStats] = useState<QuestionStat[]>([]);
  const [isLoadingStats, setIsLoadingStats] = useState(true);
  const [formAgeGroup, setFormAgeGroup] = useState<AgeGroup>('Beginners');
  const [topic, setTopic] = useState('');
  const [prompt, setPrompt] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imageMeta, setImageMeta] = useState<string>('');
  const [imageError, setImageError] = useState<string>('');
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [processingImage, setProcessingImage] = useState(false);
  const [showImageUrlInput, setShowImageUrlInput] = useState(false);
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [correctIndex, setCorrectIndex] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [explanation, setExplanation] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [importingBatch, setImportingBatch] = useState(false);
  const [stagedQuestions, setStagedQuestions] = useState<StagedQuestion[]>([]);
  const [importNotes, setImportNotes] = useState<string>('');
  const [sourceFileName, setSourceFileName] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const formCardRef = useRef<HTMLDivElement | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteDuplicates, setConfirmDeleteDuplicates] = useState<'group' | 'all' | null>(null);
  const [deletingDuplicates, setDeletingDuplicates] = useState(false);

  const countsByGroup = useMemo(() => {
    const counts: Record<AgeGroup, number> = {
      Beginners: 0,
      Primary: 0,
      Juniors: 0,
      Intermediate: 0,
      Seniors: 0,
      Open: 0,
    };
    questions.forEach((q) => {
      counts[q.ageGroup] = (counts[q.ageGroup] || 0) + 1;
    });
    return counts;
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    const queryLower = searchTerm.trim().toLowerCase();
    return questions
      .filter((q) => q.ageGroup === selectedGroup)
      .filter((q) => {
        if (!queryLower) return true;
        return (
          q.prompt.toLowerCase().includes(queryLower) ||
          q.topic.toLowerCase().includes(queryLower) ||
          q.options.some((opt) => opt.toLowerCase().includes(queryLower))
        );
      });
  }, [questions, searchTerm, selectedGroup]);

  useEffect(() => {
    if (!user || !user.emailVerified || !isAdmin) {
      setQuestionStats([]);
      setIsLoadingStats(false);
      return;
    }

    setIsLoadingStats(true);
    const unsub = subscribeQuestionStats(
      (items) => {
        setQuestionStats(items);
        setIsLoadingStats(false);
      },
      () => {
        setIsLoadingStats(false);
      }
    );

    return () => unsub();
  }, [isAdmin, user]);

  const statsByQuestionId = useMemo(() => {
    const map = new Map<string, QuestionStat>();
    questionStats.forEach((s) => map.set(s.questionId, s));
    return map;
  }, [questionStats]);

  const missedQuestionCount = useMemo(() => {
    const activeIds = new Set(questions.map((q) => q.id));
    return questionStats.filter(
      (s) => activeIds.has(s.questionId) && s.wrongCount > 0
    ).length;
  }, [questionStats, questions]);

  const duplicateAnalysis = useMemo(
    () => findDuplicateQuestions(questions),
    [questions]
  );

  const selectedGroupDuplicateIds = useMemo(
    () =>
      questions
        .filter(
          (q) =>
            q.ageGroup === selectedGroup &&
            duplicateAnalysis.duplicateIdSet.has(q.id)
        )
        .map((q) => q.id),
    [duplicateAnalysis.duplicateIdSet, questions, selectedGroup]
  );

  const showLivePreview = useMemo(
    () =>
      hasMathMarkup(prompt) ||
      options.some((opt) => hasMathMarkup(opt)) ||
      hasMathMarkup(explanation) ||
      Boolean(imageUrl.trim()),
    [prompt, options, explanation, imageUrl]
  );

  const handleSelectGroup = (group: AgeGroup) => {
    setSelectedGroup(group);
    if (!editingId) {
      setFormAgeGroup(group);
    }
  };

  const resetForm = (targetGroup?: AgeGroup) => {
    setEditingId(null);
    setFormAgeGroup(targetGroup ?? selectedGroup);
    setTopic('');
    setPrompt('');
    setImageUrl('');
    setImageMeta('');
    setImageError('');
    setIsDraggingImage(false);
    setShowImageUrlInput(false);
    setOptions(['', '', '', '']);
    setCorrectIndex(0);
    setExplanation('');
  };

  const handleStartEdit = (q: Question) => {
    setEntryMode('single');
    setEditingId(q.id);
    setFormAgeGroup(q.ageGroup);
    setTopic(q.topic);
    setPrompt(q.prompt);
    setImageUrl(q.imageUrl || '');
    setImageMeta(q.imageUrl ? 'Existing attached image' : '');
    setImageError('');
    setIsDraggingImage(false);
    setShowImageUrlInput(Boolean(q.imageUrl && q.imageUrl.startsWith('https://')));
    setOptions([...q.options]);
    setCorrectIndex(q.correctIndex);
    setExplanation(q.explanation || '');
    setConfirmDeleteId(null);
    setFeedback(null);
    formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleQuestionImageFile = async (file: File | undefined) => {
    if (!file) return;
    setImageError('');
    setProcessingImage(true);
    try {
      const processed = await processQuestionImageFile(file);
      setImageUrl(processed.dataUrl);
      setImageMeta(`${processed.width}×${processed.height} px · ${processed.approxKb} KB`);
      setShowImageUrlInput(false);
    } catch (err) {
      setImageError(
        err instanceof Error ? err.message : 'Unable to process the dropped image.'
      );
    } finally {
      setProcessingImage(false);
      if (imageInputRef.current) {
        imageInputRef.current.value = '';
      }
    }
  };

  const handleStagedImageDrop = async (tempId: string, file: File | undefined) => {
    if (!file || !isImageFile(file)) return;
    setFeedback(null);
    try {
      const processed = await processQuestionImageFile(file);
      setStagedQuestions((prev) =>
        prev.map((item) =>
          item.tempId === tempId ? { ...item, imageUrl: processed.dataUrl } : item
        )
      );
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to attach dropped image.',
      });
    }
  };

  const handleOptionChange = (index: number, value: string) => {
    setOptions((prev) => prev.map((item, i) => (i === index ? value : item)));
  };

  const handleAddOption = () => {
    if (options.length >= MAX_QUESTION_OPTIONS) return;
    setOptions((prev) => [...prev, '']);
  };

  const handleRemoveOption = (index: number) => {
    if (options.length <= 2) return;
    setOptions((prev) => prev.filter((_, i) => i !== index));
    if (correctIndex === index) {
      setCorrectIndex(0);
    } else if (correctIndex > index) {
      setCorrectIndex((correctIndex - 1) as 0 | 1 | 2 | 3 | 4);
    }
  };

  const handleSubmitSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFeedback(null);
    if (imageUrl.trim() && !isValidQuestionImageUrl(imageUrl)) {
      setImageError('Image URL must start with https:// or be a dropped image file.');
      return;
    }
    const payload: NewQuestionInput = {
      ageGroup: formAgeGroup,
      topic: topic.trim() || 'General',
      prompt,
      imageUrl: imageUrl.trim(),
      options,
      correctIndex,
      explanation,
    };

    const candidateKey = getQuestionDuplicateKey(payload);
    const hasDuplicate = questions.some(
      (q) => q.id !== editingId && getQuestionDuplicateKey(q) === candidateKey
    );
    if (hasDuplicate) {
      setFeedback({
        type: 'error',
        text: `A duplicate question with this prompt already exists in the ${formAgeGroup} bank.`,
      });
      return;
    }

    setSubmitting(true);

    try {
      if (editingId) {
        await updateQuestion(editingId, payload);
        setSelectedGroup(formAgeGroup);
        resetForm(formAgeGroup);
        setFeedback({
          type: 'success',
          text: `Question updated in the ${formAgeGroup} question bank.`,
        });
      } else {
        await createQuestion(payload, user.uid);
        resetForm(formAgeGroup);
        setFeedback({
          type: 'success',
          text: `Question added to the ${formAgeGroup} question bank.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : editingId
              ? 'Failed to update question.'
              : 'Failed to add question.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSeedStarter = async () => {
    if (!user) return;
    setSeeding(true);
    setFeedback(null);
    try {
      const added = await seedStarterQuestions(user.uid, questions);
      setFeedback({
        type: 'success',
        text:
          added > 0
            ? `Added ${added} starter questions across the age-group banks.`
            : 'All starter questions are already present in Firestore.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to populate starter questions.',
      });
    } finally {
      setSeeding(false);
    }
  };

  const handleRemove = async (questionId: string) => {
    setDeletingId(questionId);
    setFeedback(null);
    try {
      await deleteQuestion(questionId);
      setConfirmDeleteId(null);
      if (editingId === questionId) {
        resetForm();
      }
      setFeedback({
        type: 'success',
        text: 'Question removed from the bank.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to remove question.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteDuplicates = async (scope: 'group' | 'all') => {
    const idsToDelete =
      scope === 'group' ? selectedGroupDuplicateIds : duplicateAnalysis.duplicateIds;
    if (idsToDelete.length === 0) return;

    setDeletingDuplicates(true);
    setFeedback(null);
    try {
      const deletedCount = await deleteQuestionsBatch(idsToDelete);
      setConfirmDeleteDuplicates(null);
      if (editingId && idsToDelete.includes(editingId)) {
        resetForm();
      }
      setFeedback({
        type: 'success',
        text: `Deleted ${deletedCount} duplicate question${deletedCount === 1 ? '' : 's'}${
          scope === 'group' ? ` from ${selectedGroup}` : ' across the question bank'
        }.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Unable to delete duplicate questions.',
      });
    } finally {
      setDeletingDuplicates(false);
    }
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setFeedback(null);
    setImportNotes('');
    setStagedQuestions([]);
    setSourceFileName(file.name);

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const isPdf = file.type === 'application/pdf' || ext === 'pdf';
    const isSpreadsheet = ['xlsx', 'xls', 'csv'].includes(ext);

    if (!isPdf && !isSpreadsheet) {
      setFeedback({
        type: 'error',
        text: 'Unsupported file type. Please upload a .pdf, .xlsx, .xls, or .csv file.',
      });
      return;
    }

    setParsingFile(true);
    try {
      if (isSpreadsheet) {
        const result = await parseSpreadsheetFile(file, selectedGroup);
        if (result.questions.length === 0) {
          setFeedback({
            type: 'error',
            text:
              result.skippedRows[0]?.reason ||
              'No valid multiple-choice questions were found in this spreadsheet.',
          });
          return;
        }
        const seenKeys = new Set(questions.map((q) => getQuestionDuplicateKey(q)));
        const uniqueImported: NewQuestionInput[] = [];
        let dupCount = 0;
        for (const item of result.questions) {
          const key = getQuestionDuplicateKey(item);
          if (seenKeys.has(key)) {
            dupCount++;
            continue;
          }
          seenKeys.add(key);
          uniqueImported.push(item);
        }

        if (uniqueImported.length === 0) {
          setFeedback({
            type: 'error',
            text: 'All valid rows in this spreadsheet are duplicates of questions already in the bank.',
          });
          return;
        }

        setStagedQuestions(
          uniqueImported.map((q, idx) => ({
            ...q,
            tempId: `xlsx_${Date.now()}_${idx}`,
            selected: true,
          }))
        );
        const notes: string[] = [];
        if (dupCount > 0) {
          notes.push(`Excluded ${dupCount} duplicate question(s) already in the bank or file.`);
        }
        if (result.skippedRows.length > 0) {
          notes.push(
            `Skipped ${result.skippedRows.length} invalid row(s): ${result.skippedRows
              .slice(0, 3)
              .map((r) => `Row ${r.rowNumber} (${r.reason})`)
              .join('; ')}`
          );
        }
        if (notes.length > 0) {
          setImportNotes(notes.join(' '));
        }
      } else {
        if (file.size > 15 * 1024 * 1024) {
          throw new Error('PDF exceeds 15 MB. Please upload a smaller PDF file.');
        }
        const pdfBase64 = await fileToBase64(file);
        const res = await fetch('/api/parse-pdf-questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pdfBase64,
            defaultAgeGroup: selectedGroup,
          }),
        });
        const data = (await res.json()) as {
          questions?: NewQuestionInput[];
          skippedCount?: number;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to parse PDF file.');
        }
        const extracted = data.questions || [];
        if (extracted.length === 0) {
          setFeedback({
            type: 'error',
            text: 'No multiple-choice questions (2 to 5 options) could be extracted from this PDF.',
          });
          return;
        }

        const seenKeys = new Set(questions.map((q) => getQuestionDuplicateKey(q)));
        const uniqueExtracted: NewQuestionInput[] = [];
        let dupCount = 0;
        for (const item of extracted) {
          const key = getQuestionDuplicateKey(item);
          if (seenKeys.has(key)) {
            dupCount++;
            continue;
          }
          seenKeys.add(key);
          uniqueExtracted.push(item);
        }

        if (uniqueExtracted.length === 0) {
          setFeedback({
            type: 'error',
            text: 'All extracted questions from this PDF are duplicates of questions already in the bank.',
          });
          return;
        }

        setStagedQuestions(
          uniqueExtracted.map((q, idx) => ({
            ...q,
            tempId: `pdf_${Date.now()}_${idx}`,
            selected: true,
          }))
        );
        const notes: string[] = [];
        if (dupCount > 0) {
          notes.push(`Excluded ${dupCount} duplicate question(s) already in the bank or repeated in the PDF.`);
        }
        if (data.skippedCount && data.skippedCount > 0) {
          notes.push(
            `Skipped ${data.skippedCount} incomplete or non-multiple-choice item(s) in the PDF.`
          );
        }
        if (notes.length > 0) {
          setImportNotes(notes.join(' '));
        }
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to parse uploaded file.',
      });
    } finally {
      setParsingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleCommitBatch = async () => {
    if (!user) return;
    const toImport = stagedQuestions.filter((q) => q.selected);
    if (toImport.length === 0) return;
    setImportingBatch(true);
    setFeedback(null);
    try {
      const { importedCount, skippedDuplicates } = await createQuestionsBatch(
        toImport,
        user.uid,
        questions
      );
      setStagedQuestions([]);
      setImportNotes('');
      setSourceFileName('');
      setFeedback({
        type: 'success',
        text:
          skippedDuplicates > 0
            ? `Imported ${importedCount} question${importedCount === 1 ? '' : 's'} into Firestore (skipped ${skippedDuplicates} duplicate${skippedDuplicates === 1 ? '' : 's'}).`
            : `Imported ${importedCount} question${importedCount === 1 ? '' : 's'} into Firestore.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Batch import failed.',
      });
    } finally {
      setImportingBatch(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
          <Database className="w-9 h-9 text-blue-700 mx-auto" aria-hidden="true" />
          <h1 className="text-xl font-bold text-slate-900">
            Admin Question Bank Management
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Sign in with your administrator Google account to add or remove questions across all six age-group banks.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
          >
            Sign In with Google
          </button>
        </div>
      </div>
    );
  }

  if (isCheckingAdmin) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14 text-center text-sm text-slate-500">
        Verifying administrator permissions...
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-4">
          <div className="flex items-center gap-2.5 text-amber-800">
            <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h1 className="text-lg font-bold text-slate-900">
              Administrator Access Required
            </h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Signed in as <strong>{user.email}</strong>. Only authorized quiz administrators can add or remove questions from the question bank.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">
            Question Bank Administration
          </h1>
          <p className="text-sm text-slate-600">
            Manage questions across divisions, review most-missed problems to guide instruction, and write equations in LaTeX ($...$ or $$...$$).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setAdminSection('bank')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                adminSection === 'bank'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5" aria-hidden="true" />
              Question Bank ({questions.length})
            </button>
            <button
              type="button"
              onClick={() => setAdminSection('focus')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                adminSection === 'focus'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
              Teaching Focus
              {missedQuestionCount > 0 && (
                <span className="font-mono tabular-nums text-red-700">
                  ({missedQuestionCount})
                </span>
              )}
            </button>
          </div>

          {adminSection === 'bank' && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedStarter}
              className="px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {seeding ? 'Populating Starter Bank...' : 'Load Starter Bank (36 Qs)'}
            </button>
          )}
        </div>
      </div>

      {adminSection === 'focus' ? (
        <TeachingFocusView
          questions={questions}
          stats={questionStats}
          isLoadingStats={isLoadingStats}
          onEditQuestion={(q) => {
            setAdminSection('bank');
            setSelectedGroup(q.ageGroup);
            setTimeout(() => {
              handleStartEdit(q);
            }, 0);
          }}
          onResetStats={async (ids) => {
            const count = await resetQuestionStats(ids);
            setFeedback({
              type: 'success',
              text: `Reset analytics for ${count} question${count === 1 ? '' : 's'}.`,
            });
          }}
        />
      ) : (
        <>

      {/* Age Group Filter Tabs */}
      <div
        role="tablist"
        aria-label="Admin age group banks"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 p-1.5 bg-slate-100 rounded-xl"
      >
        {AGE_GROUPS.map((group) => {
          const active = group === selectedGroup;
          return (
            <button
              key={group}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectGroup(group)}
              className={`px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold truncate">{group}</span>
                <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                  {countsByGroup[group]}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {duplicateAnalysis.duplicateIds.length > 0 && (
        <div className="px-4 py-3.5 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-amber-950">
            <strong>{duplicateAnalysis.duplicateIds.length}</strong> duplicate question
            {duplicateAnalysis.duplicateIds.length === 1 ? '' : 's'} detected across your question banks
            {selectedGroupDuplicateIds.length > 0
              ? ` (${selectedGroupDuplicateIds.length} in ${selectedGroup}).`
              : '.'}{' '}
            <span className="text-amber-800">
              One copy of each question is preserved automatically.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {confirmDeleteDuplicates ? (
              <>
                <button
                  type="button"
                  disabled={deletingDuplicates}
                  onClick={() => void handleDeleteDuplicates(confirmDeleteDuplicates)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {deletingDuplicates
                    ? 'Deleting Duplicates...'
                    : confirmDeleteDuplicates === 'group'
                      ? `Confirm Delete (${selectedGroupDuplicateIds.length} in ${selectedGroup})`
                      : `Confirm Delete All (${duplicateAnalysis.duplicateIds.length})`}
                </button>
                <button
                  type="button"
                  disabled={deletingDuplicates}
                  onClick={() => setConfirmDeleteDuplicates(null)}
                  className="px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:text-amber-950 cursor-pointer"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                {selectedGroupDuplicateIds.length > 0 &&
                  selectedGroupDuplicateIds.length < duplicateAnalysis.duplicateIds.length && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDuplicates('group')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Delete {selectedGroupDuplicateIds.length} in {selectedGroup}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setConfirmDeleteDuplicates('all')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Delete {duplicateAnalysis.duplicateIds.length} Duplicate
                  {duplicateAnalysis.duplicateIds.length === 1 ? '' : 's'}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Add / Edit Single Question OR Bulk Import (PDF / Excel) */}
        <div
          ref={formCardRef}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          {/* Entry Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setEntryMode('single')}
              className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                entryMode === 'single'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {editingId ? 'Edit Question' : 'Single Question'}
            </button>
            <button
              type="button"
              onClick={() => setEntryMode('import')}
              className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                entryMode === 'import'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Import PDF / Excel
            </button>
          </div>

          {entryMode === 'single' ? (
            <form onSubmit={handleSubmitSingle} className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {editingId
                      ? 'Edit Question'
                      : `Add Question to ${formAgeGroup}`}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {AGE_GROUP_META[formAgeGroup].bracket} · {AGE_GROUP_META[formAgeGroup].focus}
                  </p>
                </div>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => resetForm()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 rounded-md hover:text-slate-900 hover:bg-slate-200 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    Cancel Edit
                  </button>
                )}
              </div>

              {editingId && (
                <div className="space-y-1.5">
                  <label htmlFor="q-age-group" className="block text-xs font-semibold text-slate-700">
                    Age Group Division
                  </label>
                  <select
                    id="q-age-group"
                    value={formAgeGroup}
                    onChange={(e) => setFormAgeGroup(e.target.value as AgeGroup)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                  >
                    {AGE_GROUPS.map((g) => (
                      <option key={g} value={g}>
                        {g} ({AGE_GROUP_META[g].bracket})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="q-topic" className="block text-xs font-semibold text-slate-700">
                  Topic / Skill Area
                </label>
                <input
                  id="q-topic"
                  type="text"
                  maxLength={80}
                  required
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g., Mental Math, Ratios, Algebra"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="q-prompt" className="block text-xs font-semibold text-slate-700">
                  Question Prompt
                </label>
                <textarea
                  id="q-prompt"
                  rows={3}
                  minLength={3}
                  maxLength={1200}
                  required
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onPaste={(e) => {
                    const imgItem = Array.from(e.clipboardData.items).find((item) =>
                      item.type.startsWith('image/')
                    );
                    const file = imgItem?.getAsFile();
                    if (file) {
                      e.preventDefault();
                      void handleQuestionImageFile(file);
                    }
                  }}
                  placeholder="Write the problem clearly (e.g., Solve $\frac{3x}{2} - 5 = 7$)"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                />
                <p className="text-[11px] text-slate-500">
                  Supports LaTeX: inline <code className="font-mono">$x^2 + \frac&#123;1&#125;&#123;2&#125;$</code> or block <code className="font-mono">$$\sqrt&#123;a^2+b^2&#125;$$</code>
                </p>
              </div>

              {/* Question Image Drag-and-Drop Zone */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-xs font-semibold text-slate-700">
                    Question Image / Diagram (optional)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowImageUrlInput((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-blue-700 cursor-pointer"
                  >
                    <Link2 className="w-3 h-3" aria-hidden="true" />
                    {showImageUrlInput ? 'Hide URL input' : 'Or paste HTTPS URL'}
                  </button>
                </div>

                {!imageUrl ? (
                  <label
                    htmlFor="question-image-upload"
                    onDragEnter={(e) => {
                      e.preventDefault();
                      setIsDraggingImage(true);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!isDraggingImage) setIsDraggingImage(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
                        setIsDraggingImage(false);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingImage(false);
                      void handleQuestionImageFile(e.dataTransfer.files?.[0]);
                    }}
                    className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl px-4 py-5 text-center transition-colors cursor-pointer ${
                      isDraggingImage
                        ? 'border-blue-600 bg-blue-50 text-blue-900'
                        : 'border-slate-300 bg-slate-50 hover:border-blue-500 hover:bg-blue-50/30'
                    }`}
                  >
                    <input
                      ref={imageInputRef}
                      id="question-image-upload"
                      type="file"
                      accept="image/*"
                      disabled={processingImage}
                      onChange={(e) => void handleQuestionImageFile(e.target.files?.[0])}
                      className="sr-only"
                    />
                    <ImagePlus
                      className={`w-6 h-6 mb-1.5 ${
                        isDraggingImage ? 'text-blue-700' : 'text-slate-500'
                      }`}
                      aria-hidden="true"
                    />
                    <p className="text-xs font-semibold text-slate-800">
                      {processingImage
                        ? 'Optimizing image...'
                        : isDraggingImage
                          ? 'Drop image here to attach'
                          : 'Drag & drop image from your computer, or click to browse'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      PNG, JPG, WebP, GIF, or SVG · You can also paste screenshots (Ctrl+V)
                    </p>
                  </label>
                ) : (
                  <div
                    onDragEnter={(e) => {
                      e.preventDefault();
                      setIsDraggingImage(true);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!isDraggingImage) setIsDraggingImage(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
                        setIsDraggingImage(false);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingImage(false);
                      void handleQuestionImageFile(e.dataTransfer.files?.[0]);
                    }}
                    className={`relative p-3 rounded-xl border transition-colors ${
                      isDraggingImage
                        ? 'border-blue-600 bg-blue-50'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <input
                      ref={imageInputRef}
                      id="question-image-replace"
                      type="file"
                      accept="image/*"
                      disabled={processingImage}
                      onChange={(e) => void handleQuestionImageFile(e.target.files?.[0])}
                      className="sr-only"
                    />
                    <div className="flex items-start gap-3">
                      <img
                        src={imageUrl}
                        alt="Question attachment preview"
                        referrerPolicy="no-referrer"
                        className="w-24 h-20 object-contain bg-white border border-slate-200 rounded-lg shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <p className="text-xs font-medium text-slate-800 truncate">
                          {isDraggingImage
                            ? 'Drop to replace image'
                            : imageMeta || 'Attached image'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Drag another file here to replace it.
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <label
                            htmlFor="question-image-replace"
                            className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            Replace
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setImageUrl('');
                              setImageMeta('');
                              setImageError('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {showImageUrlInput && (
                  <input
                    type="url"
                    value={imageUrl.startsWith('data:') ? '' : imageUrl}
                    onChange={(e) => {
                      setImageError('');
                      setImageMeta('External HTTPS image');
                      setImageUrl(e.target.value);
                    }}
                    placeholder="https://example.com/diagram.png"
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                  />
                )}

                {imageError && (
                  <p className="text-xs text-red-700">{imageError}</p>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="block text-xs font-semibold text-slate-700">
                    Answer Choices (2 to 5 choices · mark the correct choice)
                  </span>
                  {options.length < MAX_QUESTION_OPTIONS && (
                    <button
                      type="button"
                      onClick={handleAddOption}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Add Choice {OPTION_LETTERS[options.length]}
                    </button>
                  )}
                </div>
                {options.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      name="correctOption"
                      checked={correctIndex === idx}
                      onChange={() => setCorrectIndex(idx as 0 | 1 | 2 | 3 | 4)}
                      aria-label={`Mark option ${OPTION_LETTERS[idx]} as correct`}
                      className="w-4 h-4 accent-blue-700 cursor-pointer shrink-0"
                    />
                    <span className="text-xs font-mono font-semibold text-slate-500 w-4 shrink-0">
                      {OPTION_LETTERS[idx]}
                    </span>
                    <input
                      type="text"
                      maxLength={300}
                      required
                      value={opt}
                      onChange={(e) => handleOptionChange(idx, e.target.value)}
                      placeholder={`Option ${OPTION_LETTERS[idx]} (plain text or $LaTeX$)`}
                      className="flex-1 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                    />
                    {options.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveOption(idx)}
                        aria-label={`Remove option ${OPTION_LETTERS[idx]}`}
                        className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="q-explanation" className="block text-xs font-semibold text-slate-700">
                  Brief Solution Note (optional, shown after quiz ends)
                </label>
                <input
                  id="q-explanation"
                  type="text"
                  maxLength={600}
                  value={explanation}
                  onChange={(e) => setExplanation(e.target.value)}
                  placeholder="Short explanation for post-quiz review ($...$ supported)"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                />
              </div>

              {showLivePreview && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Live Question Preview
                  </p>
                  {prompt.trim() && (
                    <div className="text-sm font-medium text-slate-900 leading-relaxed">
                      <MathText text={prompt} />
                    </div>
                  )}
                  {imageUrl.trim() && isValidQuestionImageUrl(imageUrl) && (
                    <div className="bg-white border border-slate-200 rounded-lg p-2 flex justify-center">
                      <img
                        src={imageUrl}
                        alt="Live preview figure"
                        referrerPolicy="no-referrer"
                        className="max-h-44 w-auto max-w-full object-contain rounded"
                      />
                    </div>
                  )}
                  {options.some((o) => o.trim().length > 0) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                      {options.map((opt, idx) =>
                        opt.trim() ? (
                          <div
                            key={idx}
                            className={`px-2.5 py-1.5 rounded border ${
                              correctIndex === idx
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <span className="font-mono mr-1.5">{OPTION_LETTERS[idx]}.</span>
                            <MathText text={opt} />
                          </div>
                        ) : null
                      )}
                    </div>
                  )}
                  {explanation.trim() && (
                    <div className="text-xs text-slate-600 pt-1 border-t border-slate-200/70">
                      Note: <MathText text={explanation} />
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2.5">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:bg-slate-300 transition-colors cursor-pointer"
                >
                  {editingId ? (
                    <Save className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Plus className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {submitting
                      ? 'Saving...'
                      : editingId
                        ? 'Save Changes'
                        : `Add to ${formAgeGroup} Bank`}
                  </span>
                </button>
                {editingId && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => resetForm()}
                    className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Bulk Import Questions
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload a PDF worksheet or Excel/CSV spreadsheet. Default division: <strong>{selectedGroup}</strong>.
                </p>
              </div>

              {/* Dropzone / File Selector */}
              <label
                htmlFor="bulk-file-upload"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFileUpload(e.dataTransfer.files?.[0]);
                }}
                className="block border-2 border-dashed border-slate-300 hover:border-blue-600 rounded-xl p-6 text-center bg-slate-50 hover:bg-blue-50/30 transition-colors cursor-pointer"
              >
                <input
                  ref={fileInputRef}
                  id="bulk-file-upload"
                  type="file"
                  accept=".pdf,.xlsx,.xls,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                  disabled={parsingFile}
                  onChange={(e) => void handleFileUpload(e.target.files?.[0])}
                  className="sr-only"
                />
                <Upload className="w-7 h-7 text-blue-700 mx-auto mb-2" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-900">
                  {parsingFile
                    ? 'Extracting questions from file...'
                    : 'Choose or drop PDF / Excel file'}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Supports .pdf (max 15 MB), .xlsx, .xls, and .csv
                </p>
              </label>

              {/* Format Guide & Template Download */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5 text-xs text-slate-600">
                <div className="flex items-start gap-2">
                  <FileText className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong className="text-slate-800">PDF Upload:</strong> Automatically extracts multiple-choice questions (up to 5 options A–E) and correct answers.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong className="text-slate-800">Excel / CSV Columns:</strong> Prompt, OptionA–OptionD, optional OptionE, Correct (A–E), plus optional AgeGroup, Topic, Explanation.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => downloadExcelTemplate(selectedGroup)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline pt-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download Excel Template (.xlsx)
                </button>
              </div>

              {/* Staged Questions Preview */}
              {stagedQuestions.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-700">
                      <strong>{stagedQuestions.filter((q) => q.selected).length}</strong> of{' '}
                      <strong>{stagedQuestions.length}</strong> extracted from{' '}
                      <span className="font-mono">{sourceFileName}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStagedQuestions([]);
                        setImportNotes('');
                        setSourceFileName('');
                      }}
                      className="text-xs text-slate-500 hover:text-slate-900 underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>

                  {importNotes && (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                      {importNotes}
                    </p>
                  )}

                  <div className="max-h-96 overflow-y-auto space-y-2.5 pr-1">
                    {stagedQuestions.map((sq, idx) => (
                      <div
                        key={sq.tempId}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          const dropped = e.dataTransfer.files?.[0];
                          if (dropped && isImageFile(dropped)) {
                            e.preventDefault();
                            void handleStagedImageDrop(sq.tempId, dropped);
                          }
                        }}
                        className={`p-3 rounded-lg border text-xs space-y-2 ${
                          sq.selected
                            ? 'bg-white border-slate-200'
                            : 'bg-slate-50 border-slate-200/60 opacity-60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={sq.selected}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setStagedQuestions((prev) =>
                                  prev.map((item) =>
                                    item.tempId === sq.tempId
                                      ? { ...item, selected: checked }
                                      : item
                                  )
                                );
                              }}
                              className="mt-0.5 accent-blue-700 cursor-pointer"
                            />
                            <span className="font-semibold text-slate-900 leading-snug">
                              {idx + 1}. <MathText text={sq.prompt} />
                            </span>
                          </label>
                        </div>

                        {sq.imageUrl && (
                          <div className="pl-5 flex items-center gap-2">
                            <img
                              src={sq.imageUrl}
                              alt={`Staged question ${idx + 1} figure`}
                              referrerPolicy="no-referrer"
                              className="max-h-24 w-auto object-contain rounded border border-slate-200 bg-slate-50"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setStagedQuestions((prev) =>
                                  prev.map((item) =>
                                    item.tempId === sq.tempId ? { ...item, imageUrl: '' } : item
                                  )
                                )
                              }
                              className="text-[11px] text-red-700 hover:underline cursor-pointer"
                            >
                              Remove image
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-1.5 pl-5 text-[11px] text-slate-600">
                          {sq.options.map((opt, optIdx) => (
                            <div
                              key={optIdx}
                              className={`px-2 py-1 rounded border truncate ${
                                sq.correctIndex === optIdx
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
                                  : 'bg-slate-50 border-slate-200'
                              }`}
                            >
                              {OPTION_LETTERS[optIdx]}. <MathText text={opt} />
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pl-5 pt-1">
                          <select
                            aria-label={`Division for staged question ${idx + 1}`}
                            value={sq.ageGroup}
                            onChange={(e) => {
                              const nextGroup = e.target.value as AgeGroup;
                              setStagedQuestions((prev) =>
                                prev.map((item) =>
                                  item.tempId === sq.tempId
                                    ? { ...item, ageGroup: nextGroup }
                                    : item
                                )
                              );
                            }}
                            className="px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded"
                          >
                            {AGE_GROUPS.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label={`Correct option for staged question ${idx + 1}`}
                            value={sq.correctIndex}
                            onChange={(e) => {
                              const nextCorrect = Number(e.target.value) as 0 | 1 | 2 | 3 | 4;
                              setStagedQuestions((prev) =>
                                prev.map((item) =>
                                  item.tempId === sq.tempId
                                    ? { ...item, correctIndex: nextCorrect }
                                    : item
                                )
                              );
                            }}
                            className="px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded"
                          >
                            {sq.options.map((_, optIdx) => (
                              <option key={OPTION_LETTERS[optIdx]} value={optIdx}>
                                Answer: {OPTION_LETTERS[optIdx]}
                              </option>
                            ))}
                          </select>

                          <span className="text-[11px] text-slate-500 truncate">
                            {sq.topic}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={
                      importingBatch ||
                      stagedQuestions.filter((q) => q.selected).length === 0
                    }
                    onClick={() => void handleCommitBatch()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:bg-slate-300 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {importingBatch
                        ? 'Importing to Firestore...'
                        : `Import ${stagedQuestions.filter((q) => q.selected).length} Question(s) to Bank`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Question Bank List */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              {selectedGroup} Bank ({filteredQuestions.length})
            </h2>

            <div className="relative w-full sm:w-64">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter questions..."
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
              />
            </div>
          </div>

          {filteredQuestions.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No questions found in {selectedGroup}. Add a new question using the form or load the starter bank.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredQuestions.map((q, index) => {
                const isEditingThis = editingId === q.id;
                const isDuplicate = duplicateAnalysis.duplicateIdSet.has(q.id);
                const stat = statsByQuestionId.get(q.id);
                return (
                  <div
                    key={q.id}
                    className={`p-5 space-y-3 transition-colors ${
                      isEditingThis
                        ? 'bg-blue-50/40 ring-1 ring-inset ring-blue-600/30'
                        : isDuplicate
                          ? 'bg-amber-50/40'
                          : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-xs text-slate-500">
                          <span className="font-mono tabular-nums font-semibold text-slate-700">
                            #{index + 1}
                          </span>
                          {' · '}
                          <span>{q.topic}</span>
                          {stat && stat.wrongCount > 0 && (
                            <span className="font-mono tabular-nums text-red-700 font-semibold">
                              {' · '}
                              {stat.wrongCount} wrong ({stat.attemptCount} attempts)
                            </span>
                          )}
                          {isEditingThis && (
                            <span className="text-blue-700 font-semibold"> · Editing</span>
                          )}
                          {isDuplicate && (
                            <span className="text-amber-800 font-semibold"> · Duplicate</span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          <MathText text={q.prompt} />
                        </p>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {confirmDeleteId === q.id ? (
                          <>
                            <button
                              type="button"
                              disabled={deletingId === q.id}
                              onClick={() => handleRemove(q.id)}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 rounded hover:bg-red-700 cursor-pointer"
                            >
                              {deletingId === q.id ? 'Removing...' : 'Confirm Remove'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEdit(q)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:text-blue-700 hover:border-blue-200 hover:bg-blue-50 transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(q.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:text-red-700 hover:border-red-200 hover:bg-red-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Remove
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {q.imageUrl && (
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-2 inline-block max-w-full">
                        <img
                          src={q.imageUrl}
                          alt={`Question ${index + 1} figure`}
                          referrerPolicy="no-referrer"
                          className="max-h-40 w-auto max-w-full object-contain rounded"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {q.options.map((opt, optIdx) => {
                        const isCorrect = optIdx === q.correctIndex;
                        return (
                          <div
                            key={optIdx}
                            className={`px-3 py-1.5 rounded-md border flex items-center justify-between gap-2 ${
                              isCorrect
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            <span>
                              <span className="font-mono mr-1.5">
                                {OPTION_LETTERS[optIdx]}.
                              </span>
                              <MathText text={opt} />
                            </span>
                            {isCorrect && (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-700 shrink-0"
                                aria-label="Correct answer"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {q.explanation && (
                      <p className="text-xs text-slate-500 pt-0.5">
                        Note: <MathText text={q.explanation} />
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
