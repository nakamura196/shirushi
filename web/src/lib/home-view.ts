/**
 * トップページの中身。**画面 (/) と API (GET /api/v1/home) が同じ関数を通る。**
 *
 * 以前は画面が公開プロジェクトとお知らせを自前で集めていて、API には同じものが無かった。
 * トップに何かを足すときは、ここに足せば両方に出る。
 *
 * **未ログインでも呼べる。** トップは誰にでも同じ landing を見せるので、
 * ここに載せてよいのは未ログインに見えて困らないものだけ。
 */

import { latestNews, type NewsItem } from '@/content/news';
import type { PublicProjectSummary, Repository, User } from '@/storage/types';

/** トップに出すお知らせの件数 */
export const HOME_NEWS_LIMIT = 3;

export interface HomeView {
  /** ログインしていれば本人。画面はこれで「プロジェクトへ」と「ログイン」を出し分ける */
  user: Pick<User, 'id' | 'name'> | null;
  /** 新しい順。ja / en の両方を返す (どちらを見せるかは呼び出し側が決める) */
  news: NewsItem[];
  /** ログインしなくても読めるプロジェクト */
  publicProjects: PublicProjectSummary[];
}

export async function homeView(repo: Repository, user: User | null): Promise<HomeView> {
  return {
    user: user ? { id: user.id, name: user.name } : null,
    news: latestNews(HOME_NEWS_LIMIT),
    publicProjects: await repo.listPublicProjects(),
  };
}
