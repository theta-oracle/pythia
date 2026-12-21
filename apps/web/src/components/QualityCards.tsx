import { MetricCard } from './MetricCard'
import { qualityCards, type QualityHealth, type QualitySource } from '../quality'

/** Четыре публичные метрики качества ответов: одна разметка на лендинге и в «Честности». */
export function QualityCards({
  health,
  sources,
}: {
  health: QualityHealth
  sources: readonly QualitySource[] | null
}) {
  return (
    <div className="quality-cards">
      {qualityCards({ health, sources }).map((card) => (
        <MetricCard
          key={card.id}
          label={card.label}
          value={card.value}
          unit={card.unit}
          note={card.note}
        />
      ))}
    </div>
  )
}
