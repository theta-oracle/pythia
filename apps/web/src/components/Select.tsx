import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { ChevronIcon } from './Icons'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface SelectProps {
  value: string
  options: readonly SelectOption[]
  onChange: (value: string) => void
  /** Название списка для программ чтения с экрана. */
  ariaLabel?: string
  /** id видимой подписи, если название рисуется рядом. */
  ariaLabelledBy?: string
  disabled?: boolean
  /** Класс оболочки: field field--select для экранов или bi-select для BI. */
  className?: string
  /** Класс кнопки-триггера: bi-input для BI. */
  triggerClassName?: string
  id?: string
}

/**
 * Выпадающий список в каноне Beat Flow вместо системного `<select>`:
 * нативное меню браузера (синяя подсветка, системный шрифт и рамка) не
 * подчиняется токенам темы. Здесь та же поверхность, что у поповера темы и
 * меню выгрузки, один фокусный контур на оболочке и клавиатура как у
 * списка: стрелки, Home/End, Enter/Space, Escape, Tab.
 */
export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  disabled = false,
  className,
  triggerClassName,
  id,
}: SelectProps) {
  const generatedId = useId()
  const listboxId = `${id ?? generatedId.replaceAll(':', '')}-listbox`
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [alignRight, setAlignRight] = useState(false)
  const [alignUp, setAlignUp] = useState(false)
  const [menuMaxHeight, setMenuMaxHeight] = useState<number | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selectedIndex = useMemo(
    () => options.findIndex((option) => option.value === value),
    [options, value],
  )
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null
  const label = selected?.label ?? value
  const firstEnabled = options.findIndex((option) => !option.disabled)
  const lastEnabled = (() => {
    for (let index = options.length - 1; index >= 0; index -= 1) {
      if (!options[index]?.disabled) {
        return index
      }
    }
    return -1
  })()

  useEffect(() => {
    if (disabled) {
      setOpen(false)
    }
  }, [disabled])

  const openMenu = (preferred?: number) => {
    if (disabled || firstEnabled < 0) {
      return
    }
    const candidates = [preferred, selectedIndex, firstEnabled, 0]
    const start = candidates.find(
      (index): index is number =>
        index != null && index >= 0 && index < options.length && !options[index]?.disabled,
    )
    setActiveIndex(start ?? 0)
    setOpen(true)
  }

  const closeAndFocus = () => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  const choose = (index: number) => {
    const option = options[index]
    if (option == null || option.disabled) {
      return
    }
    if (option.value !== value) {
      onChange(option.value)
    }
    setOpen(false)
    triggerRef.current?.focus()
  }

  const move = (delta: 1 | -1) => {
    if (options.length === 0) {
      return
    }
    let index = activeIndex
    for (let step = 0; step < options.length; step += 1) {
      index = (index + delta + options.length) % options.length
      if (!options[index]?.disabled) {
        setActiveIndex(index)
        return
      }
    }
  }

  useEffect(() => {
    if (!open) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  useLayoutEffect(() => {
    if (!open) {
      setAlignRight(false)
      setAlignUp(false)
      setMenuMaxHeight(undefined)
      return
    }
    const place = () => {
      const root = rootRef.current
      const menu = menuRef.current
      if (root == null || menu == null) {
        return
      }
      const rootRect = root.getBoundingClientRect()
      const menuRect = menu.getBoundingClientRect()
      // Липкая шапка лежит выше содержимого в отдельном слое: раскрытый
      // вверх список не должен уходить под неё.
      const header = document.querySelector('.topbar')
      const safeTop =
        header instanceof HTMLElement ? Math.max(12, header.getBoundingClientRect().bottom + 8) : 12
      const below = window.innerHeight - rootRect.bottom - 16
      const above = rootRect.top - 8 - safeTop
      const up = menuRect.height > below && above > below
      setAlignRight(rootRect.left + menuRect.width > window.innerWidth - 12)
      setAlignUp(up)
      setMenuMaxHeight(Math.max(64, Math.min(280, up ? above : below)))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  // Фокус и прокрутка — после применения высоты меню, иначе выбранный пункт
  // внизу длинного списка остался бы за пределами видимой области.
  useLayoutEffect(() => {
    if (!open) {
      return
    }
    const target = optionRefs.current[activeIndex]
    const menu = menuRef.current
    if (target == null || menu == null) {
      return
    }
    target.focus({ preventScroll: true })
    const top = target.offsetTop
    const bottom = top + target.offsetHeight
    if (top < menu.scrollTop) {
      menu.scrollTop = top
    } else if (bottom > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = bottom - menu.clientHeight
    }
  }, [open, activeIndex, menuMaxHeight])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) {
      return
    }
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        openMenu(selectedIndex)
      }
      return
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        move(1)
        break
      case 'ArrowUp':
        event.preventDefault()
        move(-1)
        break
      case 'Home':
        event.preventDefault()
        if (firstEnabled >= 0) {
          setActiveIndex(firstEnabled)
        }
        break
      case 'End':
        event.preventDefault()
        if (lastEnabled >= 0) {
          setActiveIndex(lastEnabled)
        }
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        choose(activeIndex)
        break
      case 'Escape':
        event.preventDefault()
        closeAndFocus()
        break
      case 'Tab':
        setOpen(false)
        triggerRef.current?.focus()
        break
      default:
        break
    }
  }

  const rootClass = [
    'select',
    className,
    open ? 'select--open' : '',
    disabled ? 'select--disabled' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const triggerClass = ['select__trigger', triggerClassName].filter(Boolean).join(' ')

  return (
    <div
      ref={rootRef}
      className={rootClass}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
          setOpen(false)
        }
      }}
    >
      <button
        ref={triggerRef}
        id={id}
        className={triggerClass}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabelledBy == null ? ariaLabel : undefined}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        title={label}
        onClick={() => {
          if (disabled) {
            return
          }
          if (open) {
            setOpen(false)
          } else {
            openMenu(selectedIndex)
          }
        }}
      >
        <span className="select__sizer" aria-hidden="true">
          {options.map((option, index) => (
            <span key={`${option.value}-${index}`}>{option.label}</span>
          ))}
        </span>
        <span className="select__value">{label}</span>
        <ChevronIcon />
      </button>
      {open && (
        <div
          ref={menuRef}
          id={listboxId}
          className={[
            'select__menu',
            alignRight ? 'select__menu--right' : '',
            alignUp ? 'select__menu--up' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={menuMaxHeight == null ? undefined : { maxHeight: menuMaxHeight }}
          role="listbox"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabel == null ? ariaLabelledBy : undefined}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value
            const optionClass = [
              'select__option',
              isSelected ? 'select__option--selected' : '',
              index === activeIndex ? 'select__option--active' : '',
            ]
              .filter(Boolean)
              .join(' ')
            return (
              <button
                key={`${option.value}-${index}`}
                ref={(node) => {
                  optionRefs.current[index] = node
                }}
                className={optionClass}
                type="button"
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                tabIndex={-1}
                disabled={option.disabled}
                onMouseEnter={() => {
                  if (!option.disabled) {
                    setActiveIndex(index)
                  }
                }}
                onClick={() => choose(index)}
              >
                <span className="select__option-label">{option.label}</span>
                {isSelected && (
                  <svg
                    className="select__check"
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2.5 7.2l3 3 6-6.4" />
                  </svg>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
