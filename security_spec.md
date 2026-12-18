# Firestore Security Specification — HỆ THỐNG QUẢN LÝ LỚP HỌC & ÔN LUYỆN TOÁN THPT

## Data Invariants
1. Default-deny catch-all blocks all reads and writes to unspecified paths.
2. Only authenticated, email-verified users matching the document `{teacherUid}` (and verified owner email `pqcuong.dhstoan@gmail.com`) may access `/teachers/{teacherUid}`.
3. Document IDs must strictly match `^[a-zA-Z0-9_\-]+$` and length `<= 128`.
4. `ownerUid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. No unapproved / ghost fields are permitted (`hasOnly` on create, `affectedKeys().hasOnly()` on update).
6. Collection `list` queries are explicitly forbidden on `/teachers` to prevent scraping.

## Dirty Dozen Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. Unauthenticated read on `/teachers/uid1`.
2. Unverified email (`email_verified: false`) attempting create/update on `/teachers/uid1`.
3. Cross-user read (`auth.uid = 'attacker'` reading `/teachers/owner1`).
4. Cross-user list query (`getDocs(collection(db, 'teachers'))`).
5. Shadow field injection (`{ ...valid, isAdmin: true }`).
6. Identity spoofing (`ownerUid: 'other_uid'` while authenticated as `uid1`).
7. Immutable field mutation (changing `createdAt` or `ownerUid` on update).
8. Client-forged timestamp (`updatedAt: Timestamp.fromMillis(0)` instead of `serverTimestamp()`).
9. Oversized string DoS (`displayName` > 120 chars or `email` > 200 chars).
10. Invalid path ID (`../etc` or 200-char ID).
11. Negative count poisoning (`studentsCount: -5`).
12. Wrong type poisoning (`examsCount: "three"`).
