import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';

/**
 * トップに置く「作業の流れ」の図。機械が拾う → 生成 AI が見直す → 専門家が確かめる → 学習に戻す。
 *
 * **③ は「自信のないところだけ見る」ではなく「自信のないところから見る」。**
 * 花押の実測では自信度 0.9 以上でも 8.1% が誤りで、草名・影字は高い自信度のまま間違える
 * (docs/CONFIDENCE.md)。「だけ」と書くと、使い方の「自信度は判定に使わない」と矛盾する。
 *
 * 見た目は studio-pages.css (校異の入口と同じ和紙・朱)。クラスは .kh-gen の中で使う前提。
 * 画像 (SVG) にせず HTML で組むのは、日英の切り替えと狭い画面での縦積みをそのまま効かせるため。
 * 資料用の画像は docs/figures/workflow-{ja,en}.svg に別に置いてある。文言を変えたら両方直す。
 */
export async function WorkflowDiagram() {
  const t = await getTranslations('Studio.workflow');

  const steps = [
    { n: '①', who: t('s1Who'), title: t('s1Title'), body: t('s1Body'), human: false },
    { n: '②', who: t('s2Who'), title: t('s2Title'), body: t('s2Body'), human: false },
    { n: '③', who: t('s3Who'), title: t('s3Title'), body: t('s3Body'), human: true },
    { n: '④', who: t('s4Who'), title: t('s4Title'), body: t('s4Body'), human: false },
  ];

  return (
    <section className="kh-card" aria-labelledby="workflow-title">
      <h2 id="workflow-title">{t('title')}</h2>
      <p className="kh-note">{t('lead')}</p>

      <ol className="kl-flow">
        {steps.map((s) => (
          <li key={s.n} className={`kl-step ${s.human ? 'is-human' : ''}`}>
            {s.human && <span className="kh-seal kl-step-seal">{t('humanSeal')}</span>}
            <p className="kl-who">
              {s.n} {s.who}
            </p>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
          </li>
        ))}
      </ol>

      <p className="kl-loop">↺ {t('loop')}</p>

      <p className="kl-after">
        {t('note')}{' '}
        <Link href="/docs/usage" className="kh-sub">
          {t('more')}
        </Link>
      </p>
    </section>
  );
}
