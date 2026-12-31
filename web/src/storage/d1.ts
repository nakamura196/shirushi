/**
 * Repository = 機能スライスの合成。**このファイルはもう実装を持たない。**
 *
 * 実装は `storage/d1/<slice>.ts` にあり、ここは並べるだけ。機能を足す人が
 * 他の機能のコードと同じファイルを奪い合わないための形で、複数人
 * (複数エージェント) が同時に別々の機能を進めるための約束
 * (docs/PARALLEL_WORK.md)。
 *
 * 新しいまとまった機能を足す時:
 *   1. `types.ts` に `<機能>Repo` interface を足し、`Repository` に extends する
 *   2. `d1/<機能>.ts` に `create<機能>Repo(db)` を書く
 *   3. このファイルに 2 行 (import と合成) だけ足す
 *
 * SQL に戻したことで、Firestore 版で強いられていた歪みが消えている:
 *   - 文字は 1 行 1 文字。「1 コマ 1 ドキュメント + マップ」の詰め込みが不要
 *   - 1 MiB のドキュメント上限が無い
 *   - 招待キーの emailKey() 正規化が不要 (小文字化した生アドレスをそのまま持てる)
 *   - 文字形の横断検索がインデックス 1 本で効く
 */

import type { D1Database } from '@cloudflare/workers-types';

import { createAdminRepo } from './d1/admin';
import { createActivityRepo } from './d1/activity';
import { createAnnotationsRepo } from './d1/annotations';
import { createCanvasesRepo } from './d1/canvases';
import { createMetadataRepo } from './d1/metadata';
import { createNotesRepo } from './d1/notes';
import { createViewsRepo } from './d1/views';
import { createNotificationsRepo } from './d1/notifications';
import { createProjectKeysRepo } from './d1/projectKeys';
import { createProjectsRepo } from './d1/projects';
import { createReviewRepo } from './d1/review';
import { createSearchRepo } from './d1/search';
import { createSocialRepo } from './d1/social';
import { createSnapshotRepo } from './d1/snapshot';
import { createSourcesRepo } from './d1/sources';
import { createTextsRepo } from './d1/texts';
import { createEmailSendsRepo } from './d1/emailSends';
import { createKouiRepo } from './d1/koui';
import { createGeoRepo } from './d1/geo';
import { createUsersRepo } from './d1/users';
import type { Repository } from './types';

export function createD1Repository(db: D1Database): Repository {
  return {
    ...createUsersRepo(db),
    ...createProjectsRepo(db),
    ...createProjectKeysRepo(db),
    ...createSourcesRepo(db),
    ...createCanvasesRepo(db),
    ...createAnnotationsRepo(db),
    ...createActivityRepo(db),
    ...createSearchRepo(db),
    ...createReviewRepo(db),
    ...createSnapshotRepo(db),
    ...createTextsRepo(db),
    ...createSocialRepo(db),
    ...createNotificationsRepo(db),
    ...createMetadataRepo(db),
    ...createKouiRepo(db),
    ...createGeoRepo(db),
    ...createEmailSendsRepo(db),
    ...createNotesRepo(db),
    ...createViewsRepo(db),
    ...createAdminRepo(db),
  };
}
