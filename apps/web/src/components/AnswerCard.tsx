import { useLazyQuery, useMutation } from '@apollo/client/react'
import { useEffect, useRef, useState } from 'react'
import { describeError } from '../errors'
import {
  ORACLE_ANSWER_QUERY,
  ORACLE_FEEDBACK_MUTATION,
  frameToInput,
  knownLine,
  understoodAfterChip,
  understoodLine,
  type OracleAlternative,
  type OracleAnswer,
  type OracleAsking,
  type OracleFrame,
  type OracleFrameInput,
} from '../graphql/oracle'
import { shareUrl } from '../share'
import { OracleLoader } from './OracleLoader'
import './answer.css'

/**
 * Карточка ответа движка вопрос-ответ на «Спросить». Состояния по исходу
 * `oracleAsk`: ответ (значение или список сущностей), уточнение (причина и
 * чипы вариантов), честный отказ («Оракул пока не знает»), тишина без
 * карточки. Клик по чипу считает ответ по готовой рамке (`oracleAnswer`),
 * не трогая решатель; отказ по рамке чипа оставляет варианты — можно
 * выбрать другой. Ответ доступен скринридеру через role="status".
 */
export type AnswerState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'asking'; asking: OracleAsking }

export function AnswerCard({
  state,
  question,
  initialFrame = null,
  onFramePicked,
  onRetry,
  onPickedAnswer,
}: {
  state: AnswerState
  question?: string
  /** Рамка выбранного чипа из адреса (#ask?q=…&frame=…): ответ считается сразу. */
  initialFrame?: OracleFrameInput | null
  onFramePicked?: (frame: OracleFrame) => void
  onRetry?: () => void
  /** Ответ по выбранному чипу уточнения: «Спросить» показывает follow-up. */
  onPickedAnswer?: (frame: OracleFrame) => void
}) {
  if (state.kind === 'idle') {
    return null
  }
  if (state.kind === 'loading') {
    return (
      <section className="answer">
        <OracleLoader text="Считаю ответ…" />
      </section>
    )
  }
  if (state.kind === 'error') {
    const failure = describeError(state.error)
    return (
      <section className="answer" role="alert">
        <p className="answer__label">Ответ</p>
        <p className="answer__value answer__value--empty">{failure.title}</p>
        <p className="answer__detail" title={failure.detail}>
          Оракул не смог собрать ответ — попробуйте ещё раз.
        </p>
        {onRetry != null && (
          <button type="button" className="btn btn--ghost" onClick={onRetry}>
            Повторить
          </button>
        )}
      </section>
    )
  }
  return (
    <AskingCard
      asking={state.asking}
      question={question}
      initialFrame={initialFrame}
      onFramePicked={onFramePicked}
      onPickedAnswer={onPickedAnswer}
    />
  )
}

/** Какой вид карточки показывать. */
type AskingView =
  | { kind: 'answer'; answer: OracleAnswer }
  | { kind: 'clarify'; reason: string | null }
  | { kind: 'refuse'; reason: string | null; known: string[] }

/** Карточка по итогу вопроса: чипы уточнения и пересчёт живут внутри неё. */
function AskingCard({
  asking,
  question = '',
  initialFrame = null,
  onFramePicked,
  onPickedAnswer,
}: {
  asking: OracleAsking
  question?: string
  initialFrame?: OracleFrameInput | null
  onFramePicked?: (frame: OracleFrame) => void
  onPickedAnswer?: (frame: OracleFrame) => void
}) {
  const [understood, setUnderstood] = useState(asking.understood)
  const [pickedFrame, setPickedFrame] = useState<OracleFrame | null>(initialFrame)
  const [pickAnswer, pickState] = useLazyQuery(ORACLE_ANSWER_QUERY)
  const initialFrameRef = useRef<OracleFrameInput | null>(initialFrame)
  const pickedByHandRef = useRef(false)

  // Рамка из адреса (#ask?q=…&frame=…): считаем ответ сразу, без повтора уточнения.
  useEffect(() => {
    const frame = initialFrameRef.current
    if (frame == null) {
      return
    }
    initialFrameRef.current = null
    setUnderstood([])
    onFramePicked?.(frame)
    void pickAnswer({ variables: { frame: frameToInput(frame) } })
  }, [onFramePicked, pickAnswer])

  const picked = pickState.data?.oracleAnswer ?? null
  useEffect(() => {
    if (picked?.status === 'ANSWER' && pickedFrame != null) {
      onPickedAnswer?.(pickedFrame)
      if (pickedByHandRef.current) {
        pickedByHandRef.current = false
        // Нажатый чип размонтирован — фокус переходит на карточку ответа.
        document.getElementById('ask-answer')?.focus()
      }
    }
  }, [picked, pickedFrame, onPickedAnswer])
  // Ответ по рамке чипа есть — варианты своё дело сделали, ряд убирается.
  // Если рамка кончилась отказом, чипы остаются: можно выбрать другой вариант.
  const chips = asking.alternatives
  const showChips = chips.length > 0 && picked?.status !== 'ANSWER'

  const choose = (alternative: OracleAlternative) => {
    setUnderstood((current) => understoodAfterChip(current, alternative.axis, alternative.label))
    setPickedFrame(alternative.frame)
    pickedByHandRef.current = true
    onFramePicked?.(alternative.frame)
    void pickAnswer({ variables: { frame: frameToInput(alternative.frame) } })
  }

  if (picked == null && ((initialFrame != null && !pickState.called) || pickState.loading)) {
    return (
      <section className="answer" role="status">
        <OracleLoader />
      </section>
    )
  }
  if (pickState.error != null) {
    const failure = describeError(pickState.error)
    return (
      <>
        <section className="answer" role="status">
          <p className="answer__label">Ответ</p>
          <p className="answer__value answer__value--empty">{failure.title}</p>
          <p className="answer__detail" title={failure.detail}>
            Оракул не смог собрать ответ — попробуйте ещё раз.
          </p>
          {pickedFrame != null && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void pickAnswer({ variables: { frame: frameToInput(pickedFrame) } })}
            >
              Повторить
            </button>
          )}
        </section>
        {chips.length > 0 && <ChipsRow chips={chips} onChoose={choose} />}
      </>
    )
  }

  const view: AskingView | null = askView(asking, picked)
  if (view == null) {
    return null
  }

  const understoodText = understood.length > 0 ? `Понято: ${understoodLine(understood)}` : null

  if (view.kind === 'refuse') {
    return (
      <>
        <section className="answer" role="status">
          <p className="answer__value answer__value--empty">Оракул пока не знает</p>
          {view.reason != null && <p className="answer__detail">{view.reason}</p>}
          {view.known.length > 0 && <p className="answer__known">Знает: {knownLine(view.known)}</p>}
          {question.length > 0 && <ShareRow question={question} frame={pickedFrame} />}
        </section>
        {showChips && <ChipsRow chips={chips} onChoose={choose} />}
      </>
    )
  }

  const activeFrame = pickedFrame ?? asking.frame
  const card =
    view.kind === 'clarify' ? (
      <section className="answer" role="status">
        {understoodText != null && <p className="answer__understood">{understoodText}</p>}
        <p className="answer__label">Уточните</p>
        {view.reason != null && <p className="answer__detail">{view.reason}</p>}
        {question.length > 0 && <ShareRow question={question} />}
      </section>
    ) : (
      <AnswerSection
        answer={view.answer}
        understoodText={understoodText}
        question={question}
        frame={activeFrame}
      />
    )

  return (
    <>
      {card}
      {showChips && <ChipsRow chips={chips} onChoose={choose} />}
    </>
  )
}

/** Вид карточки по исходу и, если чип уже выбран, по ответу его рамки. */
function askView(asking: OracleAsking, picked: OracleAnswer | null): AskingView | null {
  if (picked != null) {
    return picked.status === 'ANSWER'
      ? { kind: 'answer', answer: picked }
      : { kind: 'refuse', reason: picked.reason, known: [] }
  }
  if (asking.outcome === 'ANSWER' && asking.answer != null) {
    return { kind: 'answer', answer: asking.answer }
  }
  if (asking.outcome === 'CLARIFY') {
    return { kind: 'clarify', reason: asking.reason }
  }
  if (asking.outcome === 'REFUSE') {
    return { kind: 'refuse', reason: asking.reason, known: asking.known }
  }
  // ANSWER без ответа и NONE — карточки нет.
  return null
}

/** Карточка ответа: этикетка капсом, значение с единицей или список сущностей. */
function AnswerSection({
  answer,
  understoodText,
  question = '',
  frame = null,
}: {
  answer: OracleAnswer
  understoodText: string | null
  question?: string
  frame?: OracleFrame | null
}) {
  const items = answer.items ?? []
  return (
    <section className="answer" id="ask-answer" role="status" tabIndex={-1}>
      {understoodText != null && <p className="answer__understood">{understoodText}</p>}
      <p className="answer__label">{answer.label}</p>
      {items.length > 0 ? (
        <ul className="answer__items">
          {items.map((item, index) => (
            <li key={`${item.label}-${index}`} className="answer__item">
              <span className="answer__item-label">{item.label}</span>
              <span className="answer__item-value">
                {item.value}
                {item.unit != null && <span className="answer__item-unit">{item.unit}</span>}
              </span>
              {item.detail != null && (
                <span className="answer__item-detail" title={item.detail}>
                  {item.detail}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="answer__value">
          {answer.value}
          {answer.unit != null && <span className="answer__unit"> {answer.unit}</span>}
        </p>
      )}
      <p className="answer__detail">{answer.detail}</p>
      <p className="answer__meta">{answer.meta}</p>
      <div className="answer__actions">
        <a className="answer__link" href={answer.href}>
          Показать данные
        </a>
        {question.length > 0 && <ShareButton question={question} frame={frame} />}
      </div>
      {question.length > 0 && <FeedbackForm question={question} frame={frame} />}
    </section>
  )
}

/** Кнопка публичной ссылки: /share?q=… (и frame выбранного чипа) с OG-карточкой. */
function ShareButton({ question, frame = null }: { question: string; frame?: OracleFrame | null }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle')
  const copy = () => {
    const url = shareUrl(question, window.location.origin, frame)
    const finish = (ok: boolean) => {
      setStatus(ok ? 'copied' : 'error')
      if (!ok) {
        window.prompt('Скопируйте ссылку на ответ:', url)
      }
    }
    if (navigator.clipboard?.writeText == null) {
      finish(false)
      return
    }
    void navigator.clipboard
      .writeText(url)
      .then(() => finish(true))
      .catch(() => finish(false))
  }
  return (
    <>
      <button type="button" className="answer__action" onClick={copy}>
        {status === 'copied'
          ? 'Ссылка скопирована'
          : status === 'error'
            ? 'Не удалось скопировать'
            : 'Скопировать ссылку'}
      </button>
      <span className="vh" role="status">
        {status === 'copied'
          ? 'Ссылка скопирована'
          : status === 'error'
            ? 'Не удалось скопировать'
            : ''}
      </span>
    </>
  )
}

function ShareRow({ question, frame = null }: { question: string; frame?: OracleFrame | null }) {
  return (
    <div className="answer__actions">
      <ShareButton question={question} frame={frame} />
    </div>
  )
}

/** Обратная связь: кнопка «Ответ неверный» и короткая причина (обезличенно). */
function FeedbackForm({ question, frame }: { question: string; frame: OracleFrame | null }) {
  const [open, setOpen] = useState(false)
  const [comment, setComment] = useState('')
  const [done, setDone] = useState(false)
  const [failed, setFailed] = useState(false)
  const [send, sendState] = useMutation(ORACLE_FEEDBACK_MUTATION)
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true
      inputRef.current?.focus()
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false
      openButtonRef.current?.focus()
    }
  }, [open])

  if (done) {
    return (
      <p className="answer__feedback-done" role="status">
        Спасибо, передали — проверим.
      </p>
    )
  }
  if (!open) {
    return (
      <button
        ref={openButtonRef}
        type="button"
        className="answer__feedback-open"
        onClick={() => setOpen(true)}
      >
        Ответ неверный
      </button>
    )
  }
  const submit = () => {
    setFailed(false)
    void send({
      variables: {
        question,
        frame: frame == null ? null : frameToInput(frame),
        comment: comment.trim().length > 0 ? comment.trim() : null,
      },
    })
      .then((result) => {
        if (result.data?.oracleFeedback.ok === true) {
          setDone(true)
        } else {
          setFailed(true)
        }
      })
      .catch(() => setFailed(true))
  }
  return (
    <form
      className="answer__feedback-form"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <label className="answer__feedback-label">
        Что не так с ответом?
        <input
          ref={inputRef}
          autoFocus
          className="answer__feedback-input"
          type="text"
          maxLength={500}
          value={comment}
          placeholder="Например: другое значение или период"
          onChange={(event) => setComment(event.target.value)}
        />
      </label>
      <div className="answer__feedback-actions">
        <button type="submit" className="answer__action" disabled={sendState.loading}>
          {sendState.loading ? 'Отправляю…' : 'Отправить'}
        </button>
        <button type="button" className="answer__feedback-cancel" onClick={() => setOpen(false)}>
          Отмена
        </button>
      </div>
      {failed && (
        <p className="answer__feedback-error" role="alert">
          Не удалось отправить — попробуйте ещё раз.
        </p>
      )}
    </form>
  )
}

/** Чипы вариантов уточнения под карточкой. */
function ChipsRow({
  chips,
  onChoose,
}: {
  chips: readonly OracleAlternative[]
  onChoose: (alternative: OracleAlternative) => void
}) {
  return (
    <div className="answer__chips" role="group" aria-label="Варианты уточнения">
      <p className="answer__chips-hint">Варианты:</p>
      <div className="chips">
        {chips.map((alternative, index) => (
          <button
            key={`${alternative.axis}-${index}`}
            type="button"
            className="chip"
            onClick={() => onChoose(alternative)}
          >
            {alternative.label}
          </button>
        ))}
      </div>
    </div>
  )
}
