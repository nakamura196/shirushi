-- 0036: メールのログインリンクを送った回数 (src/auth/email-send-limit.ts)
--
-- 送信の制限が Cookie だけだと、Cookie を送らないプログラムからは効かず、
-- 1 日 5 通の Firebase の枠を使い切られる。そこで送り先のアドレスごと・接続元の IP ごとに、
-- 1 日の回数をサーバーで数える。
--
-- key はアドレスや IP をそのまま持たず、鍵付きのハッシュにする (個人情報を増やさない)。
-- day は UTC の YYYY-MM-DD。前の日の行は送信のときに消すので、表は大きくならない。
-- 新しい表を足すだけなので、既存の行は 1 行も書き換わらない。
CREATE TABLE IF NOT EXISTS email_send_counts (
  key   TEXT NOT NULL,
  day   TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, day)
);
