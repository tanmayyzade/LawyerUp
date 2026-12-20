import { useState } from 'react'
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

// Mount only static actions. Stateful payment and verification buttons are owned by app.js.
const selector = '.tabs, #hero-search button.btn, #search button[type=submit], a.btn[href^="#/"]:not([id])'
const roots = new Map()
function enhance(original) {
  if (!original.isConnected || original.children.length && !original.matches('.tabs')) return
  const tabs = original.matches('.tabs')
  const host = document.createElement(tabs ? 'div' : 'span')
  host.className = 'glass-control' + (tabs ? ' choices' : original.matches('.block') ? ' wide' : '')
  host.style.cssText = original.style.cssText
  const root = createRoot(host, { onUncaughtError(error) {
    roots.delete(host)
    host.replaceWith(original)
    console.error(error)
  } })
  original.replaceWith(host)
  roots.set(host, root)
  root.render(tabs ? <Choices original={original} /> : <Action original={original} />)
}

const attempted = new WeakSet()
function scan(node) {
  if (node.nodeType !== 1 || node.closest('.glass-control')) return
  const matches = node.matches(selector) ? [node] : node.querySelectorAll(selector)
  for (const el of matches) {
    if (attempted.has(el)) continue
    attempted.add(el)
    enhance(el)
  }
}
new MutationObserver(records => {
  for (const [host, root] of roots) {
    if (!host.isConnected) {
      roots.delete(host)
      root.unmount()
    }
  }
  for (const record of records) record.addedNodes.forEach(scan)
}).observe(document.body, { childList: true, subtree: true })
scan(document.body)
