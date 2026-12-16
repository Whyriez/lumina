import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  FileEdit,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import {
  APPROVAL_CATEGORIES,
  APPROVAL_PRESETS,
  inferApprovalPolicy,
  normalizeAutoApprove,
} from '../../shared/approvalPolicy';

function getPolicyMeta(policy) {
  switch (policy) {
    case 'strict':
      return { icon: Lock, label: 'Strict' };
    case 'auto-edits':
      return { icon: FileEdit, label: 'Auto Edits' };
    case 'full-auto':
      return { icon: Zap, label: 'Full Auto' };
    case 'custom':
      return { icon: SlidersHorizontal, label: 'Custom' };
    case 'ask':
    default:
      return { icon: ShieldCheck, label: 'Ask' };
  }
}

export default function ApprovalSelector({ approvalPolicy, autoApprove, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  const normalizedPerms = normalizeAutoApprove(autoApprove, true);
  const effectivePolicy =
    approvalPolicy && approvalPolicy !== 'custom'
      ? approvalPolicy
      : inferApprovalPolicy(normalizedPerms);
  const meta = getPolicyMeta(effectivePolicy);
  const TriggerIcon = meta.icon;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleSelectPreset = (preset) => {
    onChange({
      approvalPolicy: preset.id,
      autoApprove: { ...preset.permissions },
    });
    setOpen(false);
  };

  const handleToggleCategory = (key) => {
    const nextAutoApprove = {
      ...normalizedPerms,
      [key]: !normalizedPerms[key],
    };
    const nextPolicy = inferApprovalPolicy(nextAutoApprove);
    onChange({
      approvalPolicy: nextPolicy,
      autoApprove: nextAutoApprove,
    });
  };

  return (
    <div className="approval-selector" ref={rootRef}>
      <button
        type="button"
        className={`approval-pill policy-${effectivePolicy} ${open ? 'open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        title={`Approval policy: ${meta.label} (click to configure auto-approve)`}
        aria-expanded={open}
      >
        <TriggerIcon size={11} />
        <span>{meta.label}</span>
        {open ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
      </button>

      {open && (
        <div className="approval-popover" role="dialog" aria-label="Approval Mode">
          <div className="approval-popover-head">Approval Mode</div>

          <div className="approval-presets">
            {APPROVAL_PRESETS.map((preset) => {
              const isSelected = effectivePolicy === preset.id;
              const PresetIcon = getPolicyMeta(preset.id).icon;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`approval-preset-btn ${isSelected ? 'active' : ''}`}
                  onClick={() => handleSelectPreset(preset)}
                >
                  <span className="approval-preset-icon">
                    <PresetIcon size={12} />
                  </span>
                  <div className="approval-preset-text">
                    <div className="approval-preset-title">{preset.label}</div>
                    <div className="approval-preset-desc">{preset.description}</div>
                  </div>
                  {isSelected && <Check size={12} className="approval-preset-check" />}
                </button>
              );
            })}
          </div>

          <div className="approval-divider" />

          <div className="approval-popover-subhead">Auto-Approve Permissions</div>
          <div className="approval-toggles">
            {APPROVAL_CATEGORIES.map((cat) => (
              <label key={cat.key} className="approval-toggle-row" title={cat.description}>
                <input
                  type="checkbox"
                  checked={Boolean(normalizedPerms[cat.key])}
                  onChange={() => handleToggleCategory(cat.key)}
                />
                <span>{cat.label}</span>
              </label>
            ))}
          </div>

          <div className="approval-popover-note">
            File edits remain reversible via Undo Changes.
          </div>
        </div>
      )}
    </div>
  );
}
