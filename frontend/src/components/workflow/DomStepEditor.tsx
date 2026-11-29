import React from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select } from '../ui/select'
import { Button } from '../ui/button'
import { CAPTURE_KINDS, DOM_VERBS, DomStep, DomVerb, VERB_FIELDS, WAIT_UNTIL } from './domSteps'

interface DomStepEditorProps {
  steps: DomStep[]
  onChange: (steps: DomStep[]) => void
  /** Registry keys offered as @key suggestions for the target field. */
  selectorKeys?: string[]
}

const splitList = (text: string): string[] => text.split(',').map(s => s.trim()).filter(Boolean)

const DomStepEditor: React.FC<DomStepEditorProps> = ({ steps, onChange, selectorKeys = [] }) => {
  const listId = React.useId()

  const update = (index: number, patch: Partial<DomStep>) => {
    onChange(steps.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  }
  const move = (index: number, delta: number) => {
    const to = index + delta
    if (to < 0 || to >= steps.length) return
    const next = [...steps]
    const [item] = next.splice(index, 1)
    next.splice(to, 0, item)
    onChange(next)
  }
  const remove = (index: number) => onChange(steps.filter((_, i) => i !== index))
  const add = () => onChange([...steps, { action: steps.length === 0 ? 'goto' : 'click' }])

  return (
    <div className="space-y-3">
      <datalist id={listId}>
        {selectorKeys.map(k => <option key={k} value={`@${k}`} />)}
      </datalist>
      <p className="text-xs text-white/50">
        Targets take a CSS selector or <span className="font-mono">@registry_key</span>. Values take templates such as{' '}
        <span className="font-mono">{'{{inputs.query}}'}</span>, <span className="font-mono">{'{{params.title}}'}</span> or{' '}
        <span className="font-mono">{'{{steps.listing_url}}'}</span>.
      </p>
      {steps.map((step, index) => {
        const fields = VERB_FIELDS[step.action] || ['target', 'value']
        return (
          <div key={index} className="rounded-lg border border-white/10 bg-white/[0.03] p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-white/10 grid place-items-center text-[11px] font-semibold shrink-0">{index + 1}</span>
              <Select
                aria-label="Action"
                value={step.action}
                onChange={e => update(index, { action: e.target.value as DomVerb })}
                className="h-8 py-1 w-36"
              >
                {DOM_VERBS.map(v => <option key={v} value={v}>{v}</option>)}
              </Select>
              <label className="ml-auto flex items-center gap-1.5 text-xs text-white/60">
                <input type="checkbox" checked={!!step.optional} onChange={e => update(index, { optional: e.target.checked })} />
                optional
              </label>
              <Button type="button" size="sm" variant="ghost" aria-label="Move up" onClick={() => move(index, -1)} disabled={index === 0}><ArrowUp className="h-4 w-4" /></Button>
              <Button type="button" size="sm" variant="ghost" aria-label="Move down" onClick={() => move(index, 1)} disabled={index === steps.length - 1}><ArrowDown className="h-4 w-4" /></Button>
              <Button type="button" size="sm" variant="ghost" aria-label="Remove step" onClick={() => remove(index)} className="text-red-400"><Trash2 className="h-4 w-4" /></Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {fields.includes('until') && (
                <div>
                  <Label className="text-xs text-white/60">Until</Label>
                  <Select value={step.until || ''} onChange={e => update(index, { until: e.target.value || undefined })} className="h-8 py-1 mt-1">
                    <option value="">(element visible / fixed delay)</option>
                    {WAIT_UNTIL.map(u => <option key={u} value={u}>{u}</option>)}
                  </Select>
                </div>
              )}
              {fields.includes('target') && (
                <div className={fields.includes('until') ? '' : 'md:col-span-2'}>
                  <Label className="text-xs text-white/60">{step.action === 'goto' ? 'URL' : 'Target'}</Label>
                  <Input
                    value={step.target || ''}
                    list={step.action === 'goto' ? undefined : listId}
                    onChange={e => update(index, { target: e.target.value })}
                    placeholder={step.action === 'goto' ? 'https://example.com/{{params.path}}' : "#title or @post_button or text=Publish"}
                    className="h-8 mt-1 font-mono text-xs"
                  />
                </div>
              )}
              {fields.includes('target') && step.action !== 'goto' && (
                <div className="md:col-span-2">
                  <Label className="text-xs text-white/60">Fallback targets (comma separated)</Label>
                  <Input
                    value={(step.fallback_targets || []).join(', ')}
                    onChange={e => update(index, { fallback_targets: splitList(e.target.value) })}
                    placeholder="textarea[name=body], [contenteditable=true]"
                    className="h-8 mt-1 font-mono text-xs"
                  />
                </div>
              )}
              {fields.includes('value') && (
                <div>
                  <Label className="text-xs text-white/60">{step.action === 'select' ? 'Option' : step.action === 'scroll' ? 'Pixels' : step.action === 'screenshot' ? 'File name' : 'Value'}</Label>
                  <Input value={step.value ?? ''} onChange={e => update(index, { value: e.target.value })} placeholder="{{inputs.input.title}}" className="h-8 mt-1 font-mono text-xs" />
                </div>
              )}
              {fields.includes('key') && (
                <div>
                  <Label className="text-xs text-white/60">Key</Label>
                  <Input value={step.key || ''} onChange={e => update(index, { key: e.target.value })} placeholder="Enter" className="h-8 mt-1 font-mono text-xs" />
                </div>
              )}
              {fields.includes('files') && (
                <div>
                  <Label className="text-xs text-white/60">Files (comma separated, or one template)</Label>
                  <Input
                    value={(step.files || []).join(', ')}
                    onChange={e => update(index, { files: splitList(e.target.value) })}
                    placeholder="{{inputs.input.photos}}"
                    className="h-8 mt-1 font-mono text-xs"
                  />
                </div>
              )}
              {fields.includes('match') && (
                <div>
                  <Label className="text-xs text-white/60">{step.until === 'url' ? 'URL pattern' : 'Text to match'}</Label>
                  <Input value={step.match || ''} onChange={e => update(index, { match: e.target.value })} placeholder={step.until === 'url' ? '**/confirm*' : 'Posted'} className="h-8 mt-1 font-mono text-xs" />
                </div>
              )}
              {fields.includes('mode') && (
                <div>
                  <Label className="text-xs text-white/60">Read</Label>
                  <Select value={step.mode || 'text'} onChange={e => update(index, { mode: e.target.value })} className="h-8 py-1 mt-1">
                    {CAPTURE_KINDS.map(k => <option key={k} value={k}>{k}</option>)}
                  </Select>
                </div>
              )}
              {fields.includes('mode') && step.mode === 'attr' && (
                <div>
                  <Label className="text-xs text-white/60">Attribute</Label>
                  <Input value={step.attr || ''} onChange={e => update(index, { attr: e.target.value })} placeholder="href" className="h-8 mt-1 font-mono text-xs" />
                </div>
              )}
              <div>
                <Label className="text-xs text-white/60">Save as</Label>
                <Input value={step.save_as || ''} onChange={e => update(index, { save_as: e.target.value })} placeholder="listing_url" className="h-8 mt-1 font-mono text-xs" />
              </div>
              <div>
                <Label className="text-xs text-white/60">Timeout (ms)</Label>
                <Input
                  type="number"
                  min={0}
                  value={step.timeout_ms ?? ''}
                  onChange={e => update(index, { timeout_ms: e.target.value === '' ? undefined : Number(e.target.value) })}
                  placeholder="default"
                  className="h-8 mt-1 text-xs"
                />
              </div>
            </div>
          </div>
        )
      })}
      {steps.length === 0 && <p className="text-center text-sm text-white/40 py-3">No steps yet. Start with a goto.</p>}
      <Button type="button" size="sm" variant="outline" onClick={add}><Plus className="h-4 w-4 mr-2" />Add step</Button>
    </div>
  )
}

export default DomStepEditor
