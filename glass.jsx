import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { GlassSelect } from './components/liquid-glass/glass-select'
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from './components/liquid-glass/glass-popup'
import { GlassLayer } from './components/liquid-glass/glass-layer'
import { GlassAccordion, GlassAccordionItem, GlassAccordionTrigger, GlassAccordionContent } from './components/liquid-glass/glass-accordion'
import { GlassToaster, toast } from './components/liquid-glass/glass-toast'
import { GlassInput } from './components/liquid-glass/glass-input'
import { GlassBadge } from './components/liquid-glass/glass-badge'
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogFooter, GlassDialogClose } from './components/liquid-glass/glass-dialog'
import { GlassCard } from './components/liquid-glass/glass-card'
import { GlassButtonGroup, GlassButtonGroupItem } from './components/liquid-glass/glass-button-group'
import { Checkbox } from './components/liquid-glass/controls/Checkbox'
import { createRoot } from 'react-dom/client'
import { GlassTabs } from './components/liquid-glass/glass-tabs'
import { GlassButton } from './components/liquid-glass/glass-button'

function Choices({ original }) {
  const buttons = [...original.querySelectorAll('button')]
  const [value, select] = useState(String(Math.max(0, buttons.findIndex(b => b.matches('.on')))))
  const label = original.matches('.help-tabs') ? 'Help topics'
    : buttons[0].dataset.v ? 'Appointments'
    : buttons[0].dataset.s === 'pending' ? 'Verification status' : 'Consultations'
  return <GlassTabs aria-label={label} value={value}
    highlightClassName="bg-[#dcf4eb] shadow-sm"
    options={buttons.map((b, i) => ({ value: String(i), label: b.textContent.trim() }))}
    onValueChange={next => {
      select(next)
      buttons[next].click()
    }} />
}

function Action({ original }) {
  const link = original.matches('a')
  const clear = original.matches('.ghost,.glass-btn')
  return <GlassButton asChild={link} type={link ? undefined : 'submit'}
    size={original.matches('.sm') ? 'md' : 'lg'}
    material={clear ? 'clear' : 'tinted'}
    className={clear ? 'clear-action' : 'verdict'}>
    {link ? <a href={original.getAttribute('href')}>{original.textContent}</a> : original.textContent}
  </GlassButton>
}

function Picker({ field }) {
  const [value, set] = useState(field.selectedIndex)
  const label = field.parentElement.querySelector('label,span')?.textContent || 'Rating'
  useEffect(() => {
    const sync = () => set(field.selectedIndex)
    const reset = () => queueMicrotask(sync)
    field.addEventListener('change', sync)
    field.form?.addEventListener('reset', reset)
    return () => {
      field.removeEventListener('change', sync)
      field.form?.removeEventListener('reset', reset)
    }
  }, [field])
  return <GlassSelect className="lu-picker" label={label} disabled={field.disabled}
    value={value < 0 ? null : String(value)}
    options={Array.from(field.options, (o,i) => ({value:String(i), label:o.label, disabled:o.disabled}))}
    onValueChange={next => {
      if (next == null || Number(next) === field.selectedIndex) return
      field.selectedIndex = Number(next)
      field.dispatchEvent(new Event('input', { bubbles:true }))
      field.dispatchEvent(new Event('change', { bubbles:true }))
    }} />
}

function Profile({ trigger, menu }) {
  const popup = useGlassPopup()
  const [open, set] = useState(!menu.classList.contains('hidden'))
  useEffect(() => {
    const watch = new MutationObserver(() => set(!menu.classList.contains('hidden')))
    watch.observe(menu, { attributes:true, attributeFilter:['class'] })
    return () => watch.disconnect()
  }, [menu])
  return <>{createPortal(<GlassPopupAnchor popup={popup}/>,trigger)}
    {open && createPortal(<GlassPopupSurface popup={popup}/>,menu)}</>
}

const selector = '.tabs, #hero-search button.btn, #search button[type=submit], a.btn[href^="#/"]:not([id]), .faq, input[name=q], .check:not(.chip), .badge, .modal-backdrop, div.fee-card'
const roots = new Map()
function mount(host, content, restore) {
  const root = createRoot(host, { onUncaughtError(error) {
    roots.delete(host)
    restore()
    console.error(error)
  } })
  roots.set(host, root)
  root.render(content)
}

function picker(field) {
  const host = document.createElement('span')
  host.className = 'glass-control wide picker-host'
  field.after(host)
  field.classList.add('lu-native')
  field.setAttribute('aria-hidden','true')
  field.tabIndex = -1
  const focus = () => host.querySelector('button')?.focus()
  const label = field.labels?.[0]
  const redirect = event => {
    if (!host.contains(event.target)) { event.preventDefault(); focus() }
  }
  label?.addEventListener('click',redirect)
  field.addEventListener('focus', focus)
  field.addEventListener('invalid', event => {
    if (!host.isConnected) return
    event.preventDefault()
    host.setAttribute('data-invalid','')
    host.querySelector('button')?.setAttribute('aria-invalid','true')
    window.lawyerToast?.('Choose a rating before submitting your review.',true)
    focus()
  })
  field.addEventListener('change', () => {
    host.removeAttribute('data-invalid')
    host.querySelector('button')?.removeAttribute('aria-invalid')
  })
  mount(host, <Picker field={field}/>, () => {
    field.classList.remove('lu-native')
    field.removeAttribute('aria-hidden')
    field.removeAttribute('tabindex')
    field.removeEventListener('focus', focus)
    label?.removeEventListener('click',redirect)
    host.remove()
  })
}

// Stateful controls keep their native event listeners, form ownership and disabled state.
function surface(el) {
  if (el.querySelector(':scope > .lu-surface')) return
  const layer = document.createElement('span')
  layer.className = 'lu-surface'
  layer.dataset.glassHost = ''
  layer.ariaHidden = 'true'
  el.prepend(layer)
  mount(layer, <GlassLayer pull={false} swell={false} blur={12} tint={0.15}/>, () => layer.remove())
}

function Modes({original}) {
  const [mode,setMode] = useState(original.querySelector('.on')?.dataset.mode)
  return <GlassButtonGroup aria-label="Consultation mode" size="sm">
    {Array.from(original.children, b => <GlassButtonGroupItem key={b.dataset.mode}
      aria-pressed={mode === b.dataset.mode}
      onClick={() => { b.click(); setMode(b.dataset.mode) }}>{b.textContent}</GlassButtonGroupItem>)}
  </GlassButtonGroup>
}

function enhance(original) {
  if (original.matches('#modes')) {
    const host = document.createElement('div')
    host.className = 'glass-control choices'
    original.after(host)
    original.classList.add('hidden')
    return mount(host, <Modes original={original}/>, () => { original.classList.remove('hidden'); host.remove() })
  }
  if (original.matches('.modal-backdrop') && original.querySelector('#modal-signout')) {
    const host = document.createElement('div')
    host.className = 'glass-control'
    original.replaceWith(host)
    return mount(host, <GlassDialog defaultOpen onOpenChange={open => { if (!open) host.remove() }}>
      <GlassDialogContent>
        <GlassDialogTitle>{original.querySelector('h2').textContent}</GlassDialogTitle>
        <GlassDialogDescription>{original.querySelector('.muted').textContent}</GlassDialogDescription>
        <GlassDialogFooter>
          <GlassDialogClose>Stay signed in</GlassDialogClose>
          <GlassDialogClose variant="solid" action={() => original.querySelector('#modal-signout').onclick()}>Sign out</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>, () => host.replaceWith(original))
  }
  if (original.matches('div.fee-card')) {
    const host = document.createElement('div')
    host.className = 'glass-control wide'
    original.replaceWith(host)
    return mount(host, <GlassCard className="fee-card rounded-[32px]">
      <div ref={node => { if (node) node.append(...original.childNodes) }}/>
    </GlassCard>, () => host.replaceWith(original))
  }
  if (original.matches('select')) return picker(original)
  if (original.matches('.profile-menu')) {
    const trigger = original.querySelector('#profile-toggle')
    const menu = original.querySelector('#profile-menu')
    const anchor = document.createElement('span')
    original.append(anchor)
    trigger.dataset.glassHost = ''
    menu.dataset.glassPopup = ''
    menu.dataset.glassSkip = ''
    menu.querySelectorAll('[role=menuitem]').forEach((item,i) => item.style.setProperty('--glass-i',i))
    return mount(anchor, <Profile trigger={trigger} menu={menu}/>, () => anchor.remove())
  }
  if (original.matches('.faq')) {
    const host = document.createElement('div')
    host.className = 'glass-control lu-faq'
    original.replaceWith(host)
    return mount(host, <GlassAccordion variant="tiles">
      {Array.from(original.querySelectorAll('details'), (d,i) =>
        <GlassAccordionItem key={i} value={String(i)}>
          <GlassAccordionTrigger>{d.querySelector('summary').textContent}</GlassAccordionTrigger>
          <GlassAccordionContent>{d.querySelector('p').textContent}</GlassAccordionContent>
        </GlassAccordionItem>)}
    </GlassAccordion>, () => host.replaceWith(original))
  }
  if (original.matches('.check')) {
    const box = original.querySelector('input[type=checkbox]')
    if (!box || box.required) return
    const host = document.createElement('span')
    host.className = 'glass-control lu-check'
    original.after(host)
    original.classList.add('hidden')
    const root = createRoot(host, {onUncaughtError() {original.classList.remove('hidden'); host.remove()}})
    roots.set(host,root)
    const sync = () => root.render(<Checkbox label={original.textContent.trim()} checked={box.checked}
      color="#0B7A53" disabled={box.disabled} onChange={next => {
        if (next !== box.checked) box.click()
        sync()
      }}/>)
    box.addEventListener('change',sync)
    return sync()
  }
  if (original.matches('input[name=q]')) {
    const host = document.createElement('span')
    host.className = 'glass-control wide lu-input'
    original.replaceWith(host)
    return mount(host, <GlassInput name="q" form={original.getAttribute('form') || undefined}
      aria-label={original.getAttribute('aria-label') || 'Keyword'} placeholder={original.placeholder}
      defaultValue={original.value} size="lg" />, () => host.replaceWith(original))
  }
  if (original.matches('.badge')) {
    if (original.textContent.length > 6) return
    const host = document.createElement('span')
    host.className = 'glass-control'
    host.title = original.title
    original.replaceWith(host)
    return mount(host,<GlassBadge>{original.textContent}</GlassBadge>,()=>host.replaceWith(original))
  }
  if (!original.isConnected || original.children.length && !original.matches('.tabs')) return
  const tabs = original.matches('.tabs')
  const host = document.createElement(tabs ? 'div' : 'span')
  host.className = 'glass-control' + (tabs ? ' choices' : original.matches('.block') ? ' wide' : '')
  host.style.cssText = original.style.cssText
  if (original.matches('.hide-sm')) host.classList.add('hide-sm')
  original.replaceWith(host)
  mount(host,tabs ? <Choices original={original} /> : <Action original={original} />,()=>host.replaceWith(original))
}

const attempted = new WeakSet()
function scan(node) {
  if (node.nodeType !== 1 || !node.isConnected || node.closest('.glass-control')) return
  const all = selector + ', select:not([multiple]), .profile-menu, #modes'
  const matches = node.matches(all) ? [node] : node.querySelectorAll(all)
  for (const el of matches) {
    if (!el.isConnected || attempted.has(el) || el.closest('.glass-control,[data-glass-popup]')) continue
    attempted.add(el)
    enhance(el)
  }
  const controls = '.btn, .slot, .day, .sheet-close, .fee-card, .sheet, .modal, .menu-toggle, .filter-toggle'
  for (const el of node.matches(controls) ? [node] : node.querySelectorAll(controls)) {
    if (el.isConnected && !el.closest('.glass-control')) surface(el)
  }
}
new MutationObserver(records => {
  for (const [host, root] of roots) {
    if (!host.isConnected) {
      roots.delete(host)
      root.unmount()
    }
  }
  for (const record of records) {
    record.addedNodes.forEach(scan)
    if (record.target.isConnected && record.target.matches?.('button.btn') && !record.target.closest('.glass-control')) surface(record.target)
  }
}).observe(document.body, { childList: true, subtree: true })
scan(document.body)
const notifications = document.createElement('div')
notifications.className = 'glass-control lu-notifications'
document.body.append(notifications)
mount(notifications, <GlassToaster gather={false}/>, () => { delete window.lawyerToast })
window.lawyerToast = (message, error) => error ? toast.error(message) : toast(message)
