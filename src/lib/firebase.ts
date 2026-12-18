import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on nonexistent test doc still confirms live network connection to Firestore
    return true;
  }
}

export async function signInOwnerWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

/**
 * Syncs safe teacher operational metadata snapshot to Firestore under the verified teacher UID.
 * Never writes password/PIN hashes.
 */
export async function syncWorkspaceSummaryToFirestore(payload: {
  schoolYearsCount: number;
  classroomsCount: number;
  studentsCount: number;
  examsCount: number;
  assignmentsCount: number;
  submissionsCount: number;
  displayName: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Vui lòng đăng nhập Google bằng tài khoản chủ sở hữu đã xác minh để đồng bộ Firestore.');
  }
  const path = `teachers/${user.uid}`;
  const nowIso = new Date().toISOString();
  try {
    const ref = doc(db, 'teachers', user.uid);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await setDoc(
        ref,
        {
          ownerUid: user.uid,
          email: user.email || '',
          displayName: payload.displayName.slice(0, 120),
          schoolYearsCount: payload.schoolYearsCount,
          classroomsCount: payload.classroomsCount,
          studentsCount: payload.studentsCount,
          examsCount: payload.examsCount,
          assignmentsCount: payload.assignmentsCount,
          submissionsCount: payload.submissionsCount,
          createdAt: existingSnap.data().createdAt,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } else {
      await setDoc(ref, {
        ownerUid: user.uid,
        email: user.email || '',
        displayName: payload.displayName.slice(0, 120),
        schoolYearsCount: payload.schoolYearsCount,
        classroomsCount: payload.classroomsCount,
        studentsCount: payload.studentsCount,
        examsCount: payload.examsCount,
        assignmentsCount: payload.assignmentsCount,
        submissionsCount: payload.submissionsCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return nowIso;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
