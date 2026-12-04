import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  AGE_GROUPS,
  type AgeGroup,
  type LeaderboardEntry,
  type NewQuestionInput,
  type Question,
  type QuestionStat,
  type QuizQuestionResult,
} from '../types';
import { STARTER_QUESTIONS } from '../data/starterQuestions';
import { computeNetScore } from '../utils/formatters';
import { isValidQuestionImageUrl } from '../utils/imageUpload';

function sanitizeImageUrl(raw?: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  if (!isValidQuestionImageUrl(trimmed)) {
    throw new Error(
      'Invalid question image. Drop an image file or provide an HTTPS image URL.'
    );
  }
  return trimmed;
}

export function normalizeQuestionPrompt(prompt: string): string {
  return prompt.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function getQuestionDuplicateKey(q: {
  ageGroup: AgeGroup;
  prompt: string;
  imageUrl?: string;
}): string {
  return `${q.ageGroup}::${normalizeQuestionPrompt(q.prompt)}::${(q.imageUrl || '').trim()}`;
}

export interface DuplicateAnalysis {
  duplicateIds: string[];
  duplicateIdSet: Set<string>;
  duplicateCountByGroup: Record<AgeGroup, number>;
}

export function findDuplicateQuestions(questions: Question[]): DuplicateAnalysis {
  const buckets = new Map<string, Question[]>();
  for (const q of questions) {
    const key = getQuestionDuplicateKey(q);
    const list = buckets.get(key);
    if (list) {
      list.push(q);
    } else {
      buckets.set(key, [q]);
    }
  }

  const duplicateIds: string[] = [];
  const duplicateCountByGroup: Record<AgeGroup, number> = {
    Beginners: 0,
    Primary: 0,
    Juniors: 0,
    Intermediate: 0,
    Seniors: 0,
    Open: 0,
  };

  for (const groupList of buckets.values()) {
    if (groupList.length <= 1) continue;
    // Keep the most complete / most recently updated copy; mark the rest as duplicates
    const sorted = [...groupList].sort((a, b) => {
      const expDiff = Number(Boolean(b.explanation.trim())) - Number(Boolean(a.explanation.trim()));
      if (expDiff !== 0) return expDiff;
      const optDiff = b.options.length - a.options.length;
      if (optDiff !== 0) return optDiff;
      if (b.updatedAtMs !== a.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
      return a.createdAtMs - b.createdAtMs;
    });

    for (let i = 1; i < sorted.length; i++) {
      const dup = sorted[i];
      duplicateIds.push(dup.id);
      duplicateCountByGroup[dup.ageGroup] = (duplicateCountByGroup[dup.ageGroup] || 0) + 1;
    }
  }

  return {
    duplicateIds,
    duplicateIdSet: new Set(duplicateIds),
    duplicateCountByGroup,
  };
}

function toMillis(val: unknown): number {
  if (val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return Date.now();
}

function isAgeGroup(val: unknown): val is AgeGroup {
  return typeof val === 'string' && (AGE_GROUPS as readonly string[]).includes(val);
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function subscribeActiveQuestions(
  onData: (questions: Question[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'questions';
  const q = query(collection(db, path), where('isActive', '==', true));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Question[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (
          isAgeGroup(data.ageGroup) &&
          typeof data.prompt === 'string' &&
          Array.isArray(data.options) &&
          data.options.length >= 2 &&
          data.options.length <= 5 &&
          typeof data.correctIndex === 'number'
        ) {
          const cleanOptions = data.options.slice(0, 5).map((opt) => String(opt));
          const safeMaxIdx = cleanOptions.length - 1;
          items.push({
            id: docSnap.id,
            ageGroup: data.ageGroup,
            prompt: data.prompt,
            imageUrl:
              typeof data.imageUrl === 'string' && data.imageUrl.trim().length > 0
                ? data.imageUrl.trim()
                : undefined,
            options: cleanOptions,
            correctIndex: Math.min(safeMaxIdx, Math.max(0, Math.floor(data.correctIndex))) as 0 | 1 | 2 | 3 | 4,
            topic: typeof data.topic === 'string' ? data.topic : 'General',
            explanation: typeof data.explanation === 'string' ? data.explanation : '',
            isActive: Boolean(data.isActive),
            createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
            createdAtMs: toMillis(data.createdAt),
            updatedAtMs: toMillis(data.updatedAt),
          });
        }
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeLeaderboardEntries(
  onData: (entries: LeaderboardEntry[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'leaderboard_entries';
  const q = query(collection(db, path), where('isPublished', '==', true));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: LeaderboardEntry[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (
          isAgeGroup(data.ageGroup) &&
          typeof data.studentName === 'string' &&
          typeof data.score === 'number'
        ) {
          items.push({
            id: docSnap.id,
            userId: typeof data.userId === 'string' ? data.userId : '',
            studentName: data.studentName,
            ageGroup: data.ageGroup,
            score: data.score,
            correctCount: Number(data.correctCount) || 0,
            wrongCount: Number(data.wrongCount) || 0,
            skippedCount: Number(data.skippedCount) || 0,
            totalQuestions: Number(data.totalQuestions) || 1,
            elapsedSeconds: Number(data.elapsedSeconds) || 0,
            isPublished: Boolean(data.isPublished),
            submittedAtMs: toMillis(data.submittedAt),
          });
        }
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeQuestionStats(
  onData: (stats: QuestionStat[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'question_stats';
  const q = query(collection(db, path), where('isPublished', '==', true));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: QuestionStat[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const wrongCount = Math.max(0, Number(data.wrongCount) || 0);
        const correctCount = Math.max(0, Number(data.correctCount) || 0);
        const skippedCount = Math.max(0, Number(data.skippedCount) || 0);
        const attemptCount = Math.max(
          wrongCount + correctCount + skippedCount,
          Number(data.attemptCount) || 0
        );
        if (attemptCount > 0) {
          items.push({
            questionId: typeof data.questionId === 'string' ? data.questionId : docSnap.id,
            wrongCount,
            correctCount,
            skippedCount,
            attemptCount,
            pickCounts: [
              Math.max(0, Number(data.pick0) || 0),
              Math.max(0, Number(data.pick1) || 0),
              Math.max(0, Number(data.pick2) || 0),
              Math.max(0, Number(data.pick3) || 0),
              Math.max(0, Number(data.pick4) || 0),
            ],
            updatedAtMs: toMillis(data.updatedAt),
          });
        }
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email === BOOTSTRAPPED_ADMIN_EMAIL) return true;

  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createQuestion(
  input: NewQuestionInput,
  adminUid: string
): Promise<string> {
  const prompt = input.prompt.trim().slice(0, 1200);
  const topic = (input.topic.trim() || 'General').slice(0, 80);
  const explanation = input.explanation.trim().slice(0, 600);
  const options = input.options
    .slice(0, 5)
    .map((o) => o.trim().slice(0, 300));

  if (prompt.length < 3) {
    throw new Error('Question prompt must be at least 3 characters.');
  }
  if (options.length < 2 || options.length > 5) {
    throw new Error('Questions must have between 2 and 5 answer choices.');
  }
  if (options.some((opt) => opt.length < 1)) {
    throw new Error('All added answer choices must be filled in.');
  }
  if (input.correctIndex < 0 || input.correctIndex >= options.length) {
    throw new Error('Please select a valid correct answer choice.');
  }

  const imageUrl = sanitizeImageUrl(input.imageUrl);

  const questionId = makeSafeId('q');
  const path = `questions/${questionId}`;
  try {
    await setDoc(doc(db, 'questions', questionId), {
      ageGroup: input.ageGroup,
      prompt,
      ...(imageUrl ? { imageUrl } : {}),
      options,
      correctIndex: input.correctIndex,
      topic,
      explanation,
      isActive: true,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return questionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateQuestion(
  questionId: string,
  input: NewQuestionInput
): Promise<void> {
  const prompt = input.prompt.trim().slice(0, 1200);
  const topic = (input.topic.trim() || 'General').slice(0, 80);
  const explanation = input.explanation.trim().slice(0, 600);
  const options = input.options
    .slice(0, 5)
    .map((o) => o.trim().slice(0, 300));

  if (prompt.length < 3) {
    throw new Error('Question prompt must be at least 3 characters.');
  }
  if (options.length < 2 || options.length > 5) {
    throw new Error('Questions must have between 2 and 5 answer choices.');
  }
  if (options.some((opt) => opt.length < 1)) {
    throw new Error('All added answer choices must be filled in.');
  }
  if (input.correctIndex < 0 || input.correctIndex >= options.length) {
    throw new Error('Please select a valid correct answer choice.');
  }

  const imageUrl = sanitizeImageUrl(input.imageUrl);

  const path = `questions/${questionId}`;
  try {
    await updateDoc(doc(db, 'questions', questionId), {
      ageGroup: input.ageGroup,
      prompt,
      imageUrl,
      options,
      correctIndex: input.correctIndex,
      topic,
      explanation,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteQuestion(questionId: string): Promise<void> {
  const path = `questions/${questionId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'questions', questionId));
    batch.delete(doc(db, 'question_stats', questionId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteQuestionsBatch(questionIds: string[]): Promise<number> {
  const uniqueIds = Array.from(new Set(questionIds.filter((id) => id.trim().length > 0)));
  if (uniqueIds.length === 0) return 0;

  // Each question deletes 2 docs (question + question_stats), so chunk by 200 (400 ops < 500 limit)
  const CHUNK_SIZE = 200;
  let totalDeleted = 0;

  try {
    for (let offset = 0; offset < uniqueIds.length; offset += CHUNK_SIZE) {
      const chunk = uniqueIds.slice(offset, offset + CHUNK_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((id) => {
        batch.delete(doc(db, 'questions', id));
        batch.delete(doc(db, 'question_stats', id));
      });
      await batch.commit();
      totalDeleted += chunk.length;
    }
    return totalDeleted;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'questions');
  }
}

export async function createQuestionsBatch(
  inputs: NewQuestionInput[],
  adminUid: string,
  existingQuestions: Question[] = []
): Promise<{ importedCount: number; skippedDuplicates: number }> {
  const validItems = inputs
    .map((input) => {
      const rawImage = typeof input.imageUrl === 'string' ? input.imageUrl.trim() : '';
      return {
        ageGroup: input.ageGroup,
        prompt: input.prompt.trim().slice(0, 1200),
        imageUrl: rawImage && isValidQuestionImageUrl(rawImage) ? rawImage : '',
        options: input.options.slice(0, 5).map((o) => o.trim().slice(0, 300)),
        correctIndex: input.correctIndex,
        topic: (input.topic.trim() || 'General').slice(0, 80),
        explanation: input.explanation.trim().slice(0, 600),
      };
    })
    .filter(
      (q) =>
        q.prompt.length >= 3 &&
        q.options.length >= 2 &&
        q.options.length <= 5 &&
        q.options.every((opt) => opt.length >= 1) &&
        q.correctIndex >= 0 &&
        q.correctIndex < q.options.length
    );

  if (validItems.length === 0) {
    throw new Error('No valid questions found to import.');
  }

  const seenKeys = new Set(existingQuestions.map((q) => getQuestionDuplicateKey(q)));
  const sanitized: typeof validItems = [];
  let skippedDuplicates = 0;

  for (const item of validItems) {
    const key = getQuestionDuplicateKey(item);
    if (seenKeys.has(key)) {
      skippedDuplicates++;
      continue;
    }
    seenKeys.add(key);
    sanitized.push(item);
  }

  if (sanitized.length === 0) {
    throw new Error('All selected questions are already in the question bank.');
  }

  // Commit in chunks of 400 to stay safely below Firestore's 500-operation batch limit
  const CHUNK_SIZE = 400;
  let importedCount = 0;

  try {
    for (let offset = 0; offset < sanitized.length; offset += CHUNK_SIZE) {
      const chunk = sanitized.slice(offset, offset + CHUNK_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((item, idx) => {
        const questionId = makeSafeId(`imp_${offset + idx}`);
        batch.set(doc(db, 'questions', questionId), {
          ageGroup: item.ageGroup,
          prompt: item.prompt,
          ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
          options: item.options,
          correctIndex: item.correctIndex,
          topic: item.topic,
          explanation: item.explanation,
          isActive: true,
          createdBy: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      importedCount += chunk.length;
    }
    return { importedCount, skippedDuplicates };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'questions');
  }
}

export async function seedStarterQuestions(
  adminUid: string,
  existingQuestions: Question[]
): Promise<number> {
  const existingKeys = new Set(existingQuestions.map((q) => getQuestionDuplicateKey(q)));

  const toInsert = STARTER_QUESTIONS.filter(
    (q) => !existingKeys.has(getQuestionDuplicateKey(q))
  );

  if (toInsert.length === 0) return 0;

  const batch = writeBatch(db);
  toInsert.forEach((item, idx) => {
    const id = makeSafeId(`seed_${item.ageGroup.toLowerCase()}_${idx}`);
    batch.set(doc(db, 'questions', id), {
      ageGroup: item.ageGroup,
      prompt: item.prompt.trim().slice(0, 1200),
      options: item.options.map((o) => o.trim().slice(0, 300)),
      correctIndex: item.correctIndex,
      topic: item.topic.trim().slice(0, 80),
      explanation: item.explanation.trim().slice(0, 600),
      isActive: true,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
    return toInsert.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'questions');
  }
}

export async function submitLeaderboardEntry(params: {
  userId: string;
  studentName: string;
  ageGroup: AgeGroup;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  totalQuestions: number;
  elapsedSeconds: number;
}): Promise<string> {
  const entryId = makeSafeId('lb');
  const path = `leaderboard_entries/${entryId}`;
  const cleanName = (params.studentName.trim() || 'Student').slice(0, 60);
  const correctCount = Math.max(0, Math.floor(params.correctCount));
  const wrongCount = Math.max(0, Math.floor(params.wrongCount));
  const skippedCount = Math.max(0, Math.floor(params.skippedCount));
  const totalQuestions = correctCount + wrongCount + skippedCount;
  const score = computeNetScore(correctCount, wrongCount);
  const elapsedSeconds = Math.min(1800, Math.max(0, Math.round(params.elapsedSeconds)));

  try {
    await setDoc(doc(db, 'leaderboard_entries', entryId), {
      userId: params.userId,
      studentName: cleanName,
      ageGroup: params.ageGroup,
      score,
      correctCount,
      wrongCount,
      skippedCount,
      totalQuestions,
      elapsedSeconds,
      isPublished: true,
      submittedAt: serverTimestamp(),
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteLeaderboardEntry(entryId: string): Promise<void> {
  const path = `leaderboard_entries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'leaderboard_entries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function recordQuizQuestionStats(
  records: QuizQuestionResult[]
): Promise<void> {
  if (records.length === 0) return;

  const validRecords = records.filter((r) => {
    if (!r.question?.id) return false;
    if (r.status === 'correct' || r.status === 'wrong') {
      return (
        typeof r.selectedIndex === 'number' &&
        r.selectedIndex >= 0 &&
        r.selectedIndex <= 4
      );
    }
    return r.status === 'skipped';
  });

  if (validRecords.length === 0) return;

  // Record per-question using set(..., { merge: true }) so an individual deleted question never fails the batch
  const CHUNK_SIZE = 10;
  for (let offset = 0; offset < validRecords.length; offset += CHUNK_SIZE) {
    const chunk = validRecords.slice(offset, offset + CHUNK_SIZE);
    await Promise.allSettled(
      chunk.map((r) => {
        const questionId = r.question.id;
        const isCorrect = r.status === 'correct';
        const isWrong = r.status === 'wrong';
        const isSkipped = r.status === 'skipped';
        const pick = isCorrect || isWrong ? r.selectedIndex : null;

        return setDoc(
          doc(db, 'question_stats', questionId),
          {
            questionId,
            wrongCount: increment(isWrong ? 1 : 0),
            correctCount: increment(isCorrect ? 1 : 0),
            skippedCount: increment(isSkipped ? 1 : 0),
            attemptCount: increment(1),
            pick0: increment(pick === 0 ? 1 : 0),
            pick1: increment(pick === 1 ? 1 : 0),
            pick2: increment(pick === 2 ? 1 : 0),
            pick3: increment(pick === 3 ? 1 : 0),
            pick4: increment(pick === 4 ? 1 : 0),
            isPublished: true,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      })
    );
  }
}

export async function resetQuestionStats(questionIds: string[]): Promise<number> {
  const uniqueIds = Array.from(new Set(questionIds.filter((id) => id.trim().length > 0)));
  if (uniqueIds.length === 0) return 0;

  const CHUNK_SIZE = 400;
  let resetCount = 0;

  try {
    for (let offset = 0; offset < uniqueIds.length; offset += CHUNK_SIZE) {
      const chunk = uniqueIds.slice(offset, offset + CHUNK_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((id) => {
        batch.delete(doc(db, 'question_stats', id));
      });
      await batch.commit();
      resetCount += chunk.length;
    }
    return resetCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'question_stats');
  }
}
