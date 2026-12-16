import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, RefreshCw, Search, Sparkles, Star } from 'lucide-react';

function getProviderGroup(model) {
  const id = String(model?.id || '');
  if (id.includes('/')) return id.split('/')[0].toLowerCase();
  if (model?.owned_by) return String(model.owned_by).toLowerCase();
  return 'other';
}

function formatGroupTitle(key) {
  const map = {
    combo: 'Combos & Router',
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    google: 'Google',
    gemini: 'Gemini',
    deepseek: 'DeepSeek',
    opencode: 'OpenCode',
    xai: 'xAI',
    other: 'Other Models',
  };
  return map[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

const ModelSelector = memo(function ModelSelector({
  models,
  selectedModel,
  favoriteModels = [],
  onSelectModel,
  onToggleFavoriteModel,
  onRefresh,
  isLoading,
  connectionStatus,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef(null);
  const searchInputRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [isOpen]);

  const favoriteSet = useMemo(() => new Set(favoriteModels), [favoriteModels]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.owned_by && m.owned_by.toLowerCase().includes(q))
    );
  }, [models, query]);

  const sections = useMemo(() => {
    const favorites = [];
    const groups = new Map();

    for (const model of filtered) {
      if (favoriteSet.has(model.id)) favorites.push(model);
      const key = getProviderGroup(model);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(model);
    }

    const out = [];
    if (favorites.length > 0) {
      out.push({ key: '__fav__', title: 'Favorites', items: favorites });
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === 'combo') return -1;
      if (b === 'combo') return 1;
      return a.localeCompare(b);
    });
    for (const key of keys) {
      out.push({ key, title: formatGroupTitle(key), items: groups.get(key) });
    }
    return out;
  }, [filtered, favoriteSet]);

  const trimmed = query.trim();
  const hasExact = models.some((m) => m.id.toLowerCase() === trimmed.toLowerCase());

  const choose = (id) => {
    onSelectModel(id);
    setIsOpen(false);
    setQuery('');
  };

  return (
    <div className="model-selector" ref={containerRef}>
      <button
        type="button"
        className={`model-trigger ${isOpen ? 'open' : ''}`}
        onClick={() => setIsOpen((prev) => !prev)}
        title={selectedModel || 'Select a model'}
      >
        <span className={`status-dot ${connectionStatus || 'checking'}`} />
        <span className="model-trigger-label">
          {selectedModel || (models.length > 0 ? 'Select model' : 'No models')}
        </span>
        <ChevronDown size={13} className="model-trigger-chevron" />
      </button>

      <button
        type="button"
        className={`icon-btn ${isLoading ? 'spinning' : ''}`}
        onClick={onRefresh}
        disabled={isLoading}
        title="Reload available models"
      >
        <RefreshCw size={13} />
      </button>

      {isOpen && (
        <div className="model-dropdown">
          <div className="model-search">
            <Search size={13} className="search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && trimmed) {
                  e.preventDefault();
                  if (filtered.length > 0 && hasExact) {
                    const exact = models.find((m) => m.id.toLowerCase() === trimmed.toLowerCase());
                    if (exact) choose(exact.id);
                  } else if (filtered.length === 1) {
                    choose(filtered[0].id);
                  } else {
                    choose(trimmed);
                  }
                }
              }}
              placeholder="Search or type model ID..."
            />
          </div>

          <div className="model-list">
            {trimmed && !hasExact && (
              <button
                type="button"
                className="model-custom-btn"
                onClick={() => choose(trimmed)}
              >
                <Sparkles size={13} />
                <span>
                  Use custom: <strong>{trimmed}</strong>
                </span>
              </button>
            )}

            {sections.length === 0 ? (
              <div className="model-empty">
                {models.length === 0
                  ? 'No models found. Check Settings or type a model ID above.'
                  : 'No matching models. Press Enter to use custom ID.'}
              </div>
            ) : (
              sections.map((sec) => (
                <div key={sec.key} className="model-group">
                  <div className="model-group-title">{sec.title}</div>
                  {sec.items.map((model) => {
                    const active = model.id === selectedModel;
                    const fav = favoriteSet.has(model.id);
                    return (
                      <div
                        key={`${sec.key}_${model.id}`}
                        className={`model-row ${active ? 'active' : ''}`}
                      >
                        <button
                          type="button"
                          className="model-row-btn"
                          onClick={() => choose(model.id)}
                        >
                          <span className="model-row-id">{model.id}</span>
                          {active && <Check size={13} />}
                        </button>
                        {onToggleFavoriteModel && (
                          <button
                            type="button"
                            className={`model-fav-btn ${fav ? 'starred' : ''}`}
                            onClick={() => onToggleFavoriteModel(model.id)}
                            title={fav ? 'Remove favorite' : 'Add favorite'}
                          >
                            <Star size={12} fill={fav ? 'currentColor' : 'none'} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
});

export default ModelSelector;
