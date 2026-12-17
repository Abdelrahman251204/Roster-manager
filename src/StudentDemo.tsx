// In-flow student demo: after the student identifies himself in the intake
// form, a short polished guided tour teaches registration before he picks.
// Skippable, replayable (help button), remembered per device, touches no data.
import { useState } from 'react'
import { Icon } from './icons.tsx'

const STEPS = [
  {
    title: 'أهلًا بيك — التسجيل في دقيقة',
    body: 'ده مثال تجريبي سريع يوريك تسجّل رغبتك إزاي. مفيش حاجة هتتبعت وانت بتتفرج، واختياراتك الحقيقية هتعملها بعد الشرح على طول.',
    visual: 'welcome',
  },
  {
    title: 'دوس على اليوم واختار الشيفت',
    body: 'كل يوم في الكالندر دوس عليه واختار: مورنينج (08:00–14:00)، لونج (08:00–17:00)، أو نايت (20:00–08:00 تاني يوم). اللون اللي بيظهر على اليوم هو اختيارك.',
    visual: 'calendar',
  },
  {
    title: 'قول «مش متاح» في الأيام اللي ما تنفعكش',
    body: 'عندك يوم مستحيل تنزل فيه؟ دوس عليه واختار «مش متاح». ليك عدد محدود من الأيام دي، والعداد فوق الكالندر بيوريك فاضلك كام.',
    visual: 'off',
  },
  {
    title: 'العدادات بتحسب معاك',
    body: 'فوق الكالندر هتلاقي حصتك من كل شيفت وانت اخترت كام لحد دلوقتي. لو اختيار كسر قاعدة، التطبيق هيقولك ليه فورًا بدل ما يرفضك في الآخر.',
    visual: 'counters',
  },
  {
    title: 'راجع وابعت — واحتفظ بكود التعديل',
    body: 'في الآخر راجع أيامك ودوس «ابعت رغبتي». هيطلعلك كود تعديل: صوّره واحتفظ بيه، هو اللي هتعدّل بيه رغبتك بعدين من نفس اللينك. الأولوية باللي سجّل الأول، والتعديل ما بيغيّرش ترتيبك.',
    visual: 'code',
  },
] as const

function Visual({ kind }: { kind: string }) {
  if (kind === 'calendar' || kind === 'off') {
    const cells = [
      { d: 3, wd: 'أحد', chip: 'مورنينج', color: '#d97706' },
      { d: 4, wd: 'اتنين', chip: 'لونج', color: '#2563eb' },
      { d: 5, wd: 'تلات', chip: kind === 'off' ? 'مش متاح' : 'نايت', color: kind === 'off' ? '#6b7280' : '#7c3aed' },
      { d: 6, wd: 'أربع', chip: '', color: '' },
      { d: 7, wd: 'خميس', chip: 'لونج', color: '#2563eb' },
      { d: 8, wd: 'جمعة', chip: '', color: '' },
      { d: 9, wd: 'سبت', chip: 'مورنينج', color: '#d97706' },
    ]
    return (
      <div className="demo-grid" aria-hidden>
        {cells.map((c) => (
          <div key={c.d} className={'demo-cell' + (c.chip ? ' picked' : '')}>
            <div className="d">{c.d}</div><div className="wd">{c.wd}</div>
            {c.chip && <span className="chip" style={{ background: c.color }}>{c.chip}</span>}
          </div>
        ))}
      </div>
    )
  }
  if (kind === 'counters') return (
    <div className="counters demo-counters" aria-hidden>
      <span className="counter"><span className="shift-dot" style={{ background: '#d97706', display: 'inline-block', width: 11, height: 11, marginInlineEnd: 6 }} />مورنينج: 2 من 4</span>
      <span className="counter full"><span className="shift-dot" style={{ background: '#2563eb', display: 'inline-block', width: 11, height: 11, marginInlineEnd: 6 }} />لونج: 10 من 10</span>
      <span className="counter"><span className="shift-dot" style={{ background: '#7c3aed', display: 'inline-block', width: 11, height: 11, marginInlineEnd: 6 }} />نايت: 3 من 4</span>
      <span className="counter">مش متاح: 1 من 3</span>
    </div>
  )
  if (kind === 'code') return (
    <div className="edit-code-card demo-code" aria-hidden>
      <p className="small" style={{ margin: 0 }}>كود التعديل بتاعك — احتفظ بيه، صوّره دلوقتي</p>
      <div className="code">K-000-XXXX</div>
      <p className="small">ده مثال بس — كودك الحقيقي هيطلع بعد ما تبعت.</p>
    </div>
  )
  return (
    <div className="demo-welcome" aria-hidden>
      <div className="empty-ic"><Icon name="edit" size={36} /></div>
      <div className="demo-flow">
        <span>اختار أيامك</span><i>←</i><span>راجع</span><i>←</i><span>ابعت</span><i>←</i><span>احتفظ بالكود</span>
      </div>
    </div>
  )
}

export default function StudentDemo({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0)
  const last = step === STEPS.length - 1
  return (
    <>
      <div className="scrim demo-scrim" onClick={onClose} />
      <div className="sheet demo-sheet" role="dialog" aria-modal="true" aria-label="شرح التسجيل">
        <div className="demo-head">
          <span className="badge">مثال تجريبي</span>
          <button className="btn small secondary" onClick={onClose}>تخطي</button>
        </div>
        <div className="wizard-steps" aria-hidden>
          {STEPS.map((_, i) => <i key={i} className={step >= i ? 'on' : ''} />)}
        </div>
        <div key={step} className="demo-body">
          <Visual kind={STEPS[step].visual} />
          <h2>{STEPS[step].title}</h2>
          <p className="sub">{STEPS[step].body}</p>
        </div>
        <div className="wizard-nav">
          <button className="btn secondary" disabled={step === 0}
            onClick={() => setStep(step - 1)}>رجوع</button>
          <button className="btn" autoFocus
            onClick={() => last ? onClose() : setStep(step + 1)}>
            {last ? 'فهمت — يلا أسجّل' : 'اللي بعده'}</button>
        </div>
        <p className="small" style={{ textAlign: 'center', margin: '10px 0 0' }}>
          خطوة {step + 1} من {STEPS.length}</p>
      </div>
    </>
  )
}
