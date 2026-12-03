/**
 * テスト用の `Project` 1 件。
 *
 * **`Project` に列が増えるたびにテストを直す作業をここ 1 か所に閉じる。**
 * 0015 (語彙) と 0016 (タスク定義) で `Project` に 7 列増え、同じ組み立てを
 * 複数のテストに写していると、次の migration でそのすべてが型エラーになる。
 *
 * 既定はすべて **未設定 (null)** = 本番の花押プロジェクトと同じ状態にしてある。
 * 「未設定のプロジェクトの見た目が変わらない」ことがこの一連の変更の要なので、
 * fixture の既定もそこに合わせるのが筋。
 */
import type { Project } from '../types';

export function testProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    title: 'テスト',
    description: '',
    ownerId: 'u1',
    visibility: 'private',
    attribution: '',
    license: 'CC-BY-4.0',
    personalOf: null,
    collectionUrl: null,
    guidelines: '',
    facets: [],
    objectLabel: null,
    personLabel: null,
    personPlaceholder: null,
    rejectReasons: null,
    layers: null,
    regionClasses: null,
    detectors: null,
    workflow: null,
    fields: null,
    exportProfiles: null,
    revision: 0,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}
