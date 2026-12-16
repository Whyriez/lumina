import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, RefreshCw, Search, Sparkles, Star } from 'lucide-react';

function getProviderGroup(model) {
  const id = String(model?.id || '');
  if (id.includes('/')) {
    return id.split('/')[0].toLowerCase();
  }
  if (model?.owned_by) {
    return String(model.owned_by).toLowerCase();
  }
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
    meta: 'Meta',
    qwen: 'Qwen',
    mistral: 'Mistral',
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
    const handleOutsideClick = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 30);
    } else {
      setQuery('');
    }
  }, [isOpen]);

  const favoriteSet = useMemo(() => new Set(favoriteModels), [favoriteModels]);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.owned_by && m.owned_by.toLowerCase().includes(q))
    );
  }, [models, query]);

  const groupedSections = useMemo(() => {
    const favorites = [];
    const groups = new Map();

    for (const model of filteredModels) {
      if (favoriteSet.has(model.id)) {
        favorites.push(model);
      }
      const key = getProviderGroup(model);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(model);
    }

    const sections = [];
    if (favorites.length > 0) {
      sections.push({ key: '__favorites__', title: 'Favorites', items: favorites });
    }

    const sortedKeys = [...groups.keys()].sort((a, b) => {
      if (a === 'combo') return -1;
      if (b === 'combo') return 1;
      return a.localeCompare(b);
    });

    for (const key of sortedKeys) {
      sections.push({
        key,
        title: formatGroupTitle(key),
        items: groups.get(key),
      });
    }
    return sections;
  }, [filteredModels, favoriteSet]);

  const trimmedQuery = query.trim();
  const hasExactMatch = models.some(
    (m) => m.id.toLowerCase() === trimmedQuery.toLowerCase()
  );

  const chooseModel = (modelId) => {
    onSelectModel(modelId);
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
        <span
          className={`model-status-dot ${connectionStatus || 'checking'}`}
          aria-hidden="true"
        />
        <span className="model-trigger-label">
          {selectedModel || (models.length > 0 ? 'Select model' : 'No models')}
        </span>
        <motion.span
          className="model-trigger-chevron"
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.18 }}
          style={{ display: 'inline-flex' }}
        >
          <ChevronDown size={15} />
        </motion.span>
      </button>

      <button
        type="button"
        className={`icon-btn ghost refresh-models-btn ${isLoading ? 'spinning' : ''}`}
        onClick={onRefresh}
        disabled={isLoading}
        title="Reload available models"
      >
        <RefreshCw size={15} />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            className="model-dropdown"
            initial={{ opacity: 0, y: -6, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -5, scale: 0.975 }}
            transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="model-dropdown-search">
              <Search size={14} className="search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && trimmedQuery) {
                    e.preventDefault();
                    if (filteredModels.length > 0 && hasExactMatch) {
                      const exact = models.find(
                        (m) => m.id.toLowerCase() === trimmedQuery.toLowerCase()
                      );
                      if (exact) chooseModel(exact.id);
                    } else if (filteredModels.length === 1) {
                      chooseModel(filteredModels[0].id);
                    } else {
                      chooseModel(trimmedQuery);
                    }
                  }
                }}
                placeholder="Search or type model / combo ID..."
              />
            </div>

            <div className="model-dropdown-list">
              {trimmedQuery && !hasExactMatch && (
                <button
                  type="button"
                  className="model-option custom-option"
                  onClick={() => chooseModel(trimmedQuery)}
                >
                  <Sparkles size={14} />
                  <span className="model-option-id">
                    Use custom model: <strong>{trimmedQuery}</strong>
                  </span>
                </button>
              )}

              {groupedSections.length === 0 ? (
                <div className="model-dropdown-empty">
                  {models.length === 0
                    ? 'No models found. Ensure your API endpoint is running or type a custom model ID above.'
                    : 'No matching models. Press Enter to use your input as a custom model.'}
                </div>
              ) : (
                groupedSections.map((section) => (
                  <div key={section.key} className="model-group">
                    <div className="model-group-title">{section.title}</div>
                    {section.items.map((model) => {
                      const active = model.id === selectedModel;
                      const isFav = favoriteSet.has(model.id);
                      return (
                        <div
                          key={`${section.key}_${model.id}`}
                          className={`model-option-row ${active ? 'active' : ''}`}
                        >
                          <button
                            type="button"
                            className="model-option-main-btn"
                            onClick={() => chooseModel(model.id)}
                          >
                            <span className="model-option-id">{model.id}</span>
                            {active && <Check size={14} className="model-option-check" />}
                          </button>

                          {onToggleFavoriteModel && (
                            <button
                              type="button"
                              className={`model-fav-btn ${isFav ? 'starred' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavoriteModel(model.id);
                              }}
                              title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                            >
                              <Star size={13} fill={isFav ? 'currentColor' : 'none'} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

export default ModelSelector;
