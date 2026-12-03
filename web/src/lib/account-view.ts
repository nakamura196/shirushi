/**
 * アカウントページの中身。**画面 (/account) と API (GET /api/v1/me) が同じ関数を通る。**
 *
 * 以前は画面が利用者の情報と API キーを自前で集めていて、API には
 * 「自分が誰としてログインしているか」を返すものが無かった。
 * アカウントページに何かを足すときは、ここに足せば両方に出る。
 */

import type { ApiKeyRow, Repository, User } from '@/storage/types';

export interface AccountView {
  /** 本人。Google の sub など、外の識別子は出さない */
  user: Pick<User, 'id' | 'name' | 'email' | 'picture' | 'isAdmin' | 'createdAt'>;
  /** 自分の API キー (平文は含まない。接頭辞と日時だけ) */
  keys: ApiKeyRow[];
}

export async function accountView(repo: Repository, user: User): Promise<AccountView> {
  const { id, name, email, picture, isAdmin, createdAt } = user;
  return {
    user: { id, name, email, picture, isAdmin, createdAt },
    keys: await repo.listApiKeys(user.id),
  };
}
