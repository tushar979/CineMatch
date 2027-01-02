import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import curatedActorsData from '../data/curated_actors.json'
import ActorCard, { ActorAvatar, type ActorCardItem } from './ActorCard'
import Icon from './Icon'

const CURATED_INDUSTRIES = Object.keys(curatedActorsData) as string[]

function ActorIndustryRow({
  title,
  items,
  expanded,
  onToggleExpand,
  onSelectActor,
}: {
  title: string
  items: ActorCardItem[]
  expanded: boolean
  onToggleExpand: () => void
  onSelectActor: (actor: ActorCardItem) => void
}) {
  const railRef = useRef<HTMLDivElement>(null)

  const scrollBy = (direction: -1 | 1) => {
    const rail = railRef.current
    if (!rail) return
    rail.scrollBy({ left: direction * Math.max(320, rail.clientWidth * 0.78), behavior: 'smooth' })
  }

  return (
    <section className="ba-section">
      <div className="ba-section-header">
        <h2 className="ba-section-title">
          {title}
          <span className="ba-section-count"> · {items.length}</span>
        </h2>
        <div className="ba-section-controls">
          {!expanded && (
            <div className="ba-row-arrows">
              <button
                type="button"
                className="ba-arrow-btn"
                aria-label={`Scroll ${title} left`}
                onClick={() => scrollBy(-1)}
              >
                <Icon name="arrow-right" size={16} className="ba-arrow-prev" />
              </button>
              <button
                type="button"
                className="ba-arrow-btn"
                aria-label={`Scroll ${title} right`}
                onClick={() => scrollBy(1)}
              >
                <Icon name="arrow-right" size={16} />
              </button>
            </div>
          )}
          <button
            type="button"
            className="ba-show-all-btn"
            aria-expanded={expanded}
            onClick={onToggleExpand}
          >
            {expanded ? 'Show row' : 'Show all'}
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="ba-actor-grid-full">
          {items.map((person) => (
            <ActorCard key={`${title}-${person.id}-${person.name}`} actor={person} onSelect={onSelectActor} />
          ))}
        </div>
      ) : (
        <div className="ba-rail-wrap">
          <div className="ba-actor-rail" ref={railRef}>
            {items.map((person) => (
              <div className="ba-rail-item" key={`${title}-${person.id}-${person.name}`}>
                <ActorCard actor={person} onSelect={onSelectActor} />
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

export default function ByActorBrowse({
  query,
  onQueryChange,
  searchResults,
  industryActorsMap,
  suggestionsLoading,
  activeIndustry,
  onIndustryChange,
  preferredIndustries,
  onSelectActor,
  error,
  onRetry,
  requestSearch,
}: {
  query: string
  onQueryChange: (value: string) => void
  searchResults: ActorCardItem[]
  industryActorsMap: Record<string, ActorCardItem[]>
  suggestionsLoading: boolean
  activeIndustry: string
  onIndustryChange: (industry: string) => void
  preferredIndustries: string[]
  onSelectActor: (actor: ActorCardItem) => void
  error: string
  onRetry: () => void
  requestSearch: (value: string) => void
}) {
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(-1)
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({})
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const trimmed = query.trim()

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(event.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [])

  // Only show industries that actually have a curated list (no empty rows)
  const orderedIndustries = useMemo(() => {
    const preferred = preferredIndustries.filter((id) => CURATED_INDUSTRIES.includes(id))
    const preferredSet = new Set(preferred)
    const rest = CURATED_INDUSTRIES.filter((id) => !preferredSet.has(id))
    return [...preferred, ...rest]
  }, [preferredIndustries])

  const industryChips = useMemo(
    () => ['All', ...orderedIndustries],
    [orderedIndustries],
  )

  // Build full curated sections: prefer resolved TMDB records when loaded, never hide actors missing photos
  const sections = useMemo(() => {
    const preferredSet = new Set(preferredIndustries)
    const curatedMap = curatedActorsData as Record<string, string[]>
    return orderedIndustries
      .filter((ind) => (curatedMap[ind]?.length || 0) > 0)
      .map((ind) => {
        const names = curatedMap[ind] || []
        const resolved = industryActorsMap[ind] || []
        const byName = new Map(resolved.map((a) => [a.name.trim().toLowerCase(), a]))
        const merged: ActorCardItem[] = names.map((name) => {
          const hit = byName.get(name.trim().toLowerCase())
          return hit
            ? { ...hit, industry: hit.industry || ind }
            : { id: `curated:${ind}:${name}`, name, image: '', industry: ind }
        })
        // Append any extra resolved TMDB actors returned for this industry
        const seenNames = new Set(names.map((n) => n.trim().toLowerCase()))
        for (const actor of resolved) {
          const key = actor.name.trim().toLowerCase()
          if (!seenNames.has(key)) {
            seenNames.add(key)
            merged.push({ ...actor, industry: actor.industry || ind })
          }
        }
        return {
          id: ind,
          title: ind,
          isPreferred: preferredSet.has(ind),
          items: merged,
        }
      })
  }, [industryActorsMap, orderedIndustries, preferredIndustries])

  const visibleSections = useMemo(() => {
    if (activeIndustry === 'All') return sections
    return sections.filter((section) => section.id === activeIndustry)
  }, [activeIndustry, sections])

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!trimmed) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setDropdownOpen(true)
      setHighlightedIndex((prev) => Math.min(prev + 1, searchResults.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlightedIndex((prev) => Math.max(prev - 1, -1))
    } else if (event.key === 'Enter') {
      if (dropdownOpen && highlightedIndex >= 0 && searchResults[highlightedIndex]) {
        event.preventDefault()
        setDropdownOpen(false)
        onSelectActor(searchResults[highlightedIndex])
      } else {
        setDropdownOpen(false)
        requestSearch(query)
      }
    } else if (event.key === 'Escape') {
      setDropdownOpen(false)
      setHighlightedIndex(-1)
    }
  }

  return (
    <div className="ba-page">
      {/* Hero header */}
      <header className="ba-hero">
        <div className="ba-hero-pattern" aria-hidden="true" />
        <p className="eyebrow ba-eyebrow">DISCOVER</p>
        <h1 className="ba-title">By Actor</h1>
        <p className="ba-subtitle">
          Explore filmographies from iconic performers across every cinema industry.
        </p>

        {/* Centered glass search bar */}
        <div className="ba-search-wrap" ref={searchWrapRef}>
          <form
            className="ba-search-bar"
            role="search"
            onSubmit={(event) => {
              event.preventDefault()
              setDropdownOpen(false)
              requestSearch(query)
            }}
          >
            <span className="ba-search-icon" aria-hidden="true">
              <Icon name="search" size={20} />
            </span>
            <input
              ref={inputRef}
              className="ba-search-input"
              type="text"
              value={query}
              onFocus={() => { if (trimmed) setDropdownOpen(true) }}
              onChange={(event) => {
                onQueryChange(event.target.value)
                setHighlightedIndex(-1)
                setDropdownOpen(Boolean(event.target.value.trim()))
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search any actor, in any industry"
              aria-label="Search any actor, in any industry"
              aria-expanded={dropdownOpen && Boolean(trimmed)}
              aria-controls="actor-suggestions-list"
              aria-autocomplete="list"
              autoComplete="off"
            />
            {query && (
              <button
                type="button"
                className="ba-clear-btn"
                aria-label="Clear actor search"
                onClick={() => {
                  onQueryChange('')
                  setDropdownOpen(false)
                  setHighlightedIndex(-1)
                  inputRef.current?.focus()
                }}
              >
                <Icon name="close" size={16} />
              </button>
            )}
            <button type="submit" className="ba-search-submit">
              Search
            </button>
          </form>

          {/* Suggestions dropdown */}
          {dropdownOpen && trimmed && (
            <div
              id="actor-suggestions-list"
              className="ba-suggestions"
              role="listbox"
              aria-label="Actor suggestions"
              aria-live="polite"
            >
              {suggestionsLoading && searchResults.length === 0 ? (
                <div className="ba-suggestion-empty">Searching actors…</div>
              ) : searchResults.length > 0 ? (
                searchResults.slice(0, 8).map((person, index) => (
                  <button
                    key={person.id}
                    type="button"
                    role="option"
                    aria-selected={index === highlightedIndex}
                    className={`ba-suggestion-item${index === highlightedIndex ? ' is-highlighted' : ''}`}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => {
                      setDropdownOpen(false)
                      onSelectActor(person)
                    }}
                  >
                    <ActorAvatar name={person.name} image={person.image} size={40} className="is-compact" />
                    <span className="ba-suggestion-name">{person.name}</span>
                    {person.industry && (
                      <span className="ba-actor-pill">{person.industry}</span>
                    )}
                  </button>
                ))
              ) : (
                <div className="ba-suggestion-empty">No actors found</div>
              )}
            </div>
          )}

          <p className="ba-search-hint">Search covers all industries</p>
        </div>

        {/* Industry filter chips */}
        <div className="ba-industry-row" role="group" aria-label="Browse actors by industry">
          {industryChips.map((chip) => {
            const label = chip === 'Hindi (Bollywood)' ? 'Hindi' : chip
            const selected = activeIndustry === chip
            return (
              <button
                key={chip}
                type="button"
                className={`ba-industry-chip${selected ? ' is-selected' : ''}`}
                aria-pressed={selected}
                onClick={() => onIndustryChange(chip)}
              >
                {label}
              </button>
            )
          })}
        </div>
      </header>

      {/* Error banner (keeps last loaded data visible) */}
      {error && (
        <div className="error-message ba-error" role="alert">
          <span>{error}</span>
          <button type="button" className="secondary-button" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}

      {/* Main content */}
      <div className="ba-container">
        {trimmed ? (
          <section className="ba-section">
            <div className="ba-section-header">
              <h2 className="ba-section-title">
                Search results
                <span className="ba-section-count"> · {searchResults.length}</span>
              </h2>
            </div>
            {searchResults.length > 0 ? (
              <div className="ba-actor-grid-full">
                {searchResults.map((person) => (
                  <ActorCard key={person.id} actor={person} onSelect={onSelectActor} />
                ))}
              </div>
            ) : suggestionsLoading ? (
              <div className="ba-empty-state"><p>Searching actors…</p></div>
            ) : !error ? (
              <div className="ba-empty-state">
                <p>No actors found for &ldquo;{trimmed}&rdquo;.</p>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => onQueryChange('')}
                >
                  Clear search
                </button>
              </div>
            ) : null}
          </section>
        ) : activeIndustry !== 'All' && visibleSections.length === 1 ? (
          /* Single selected industry -> full responsive grid */
          <section className="ba-section">
            <div className="ba-section-header">
              <h2 className="ba-section-title">
                {visibleSections[0].title}
                <span className="ba-section-count"> · {visibleSections[0].items.length}</span>
              </h2>
            </div>
            <div className="ba-actor-grid-full">
              {visibleSections[0].items.map((person) => (
                <ActorCard key={`${visibleSections[0].id}-${person.id}-${person.name}`} actor={person} onSelect={onSelectActor} />
              ))}
            </div>
          </section>
        ) : (
          /* "All" -> compact horizontal carousel row per industry */
          visibleSections.map((section, idx) => {
            const showYourLabel = section.isPreferred && (idx === 0 || !visibleSections[idx - 1].isPreferred)
            const showMoreLabel = !section.isPreferred && idx > 0 && visibleSections[idx - 1].isPreferred
            return (
              <div key={section.id} className="ba-section-group">
                {showYourLabel && <p className="ba-group-label">Your industries</p>}
                {showMoreLabel && <p className="ba-group-label">More industries</p>}
                <ActorIndustryRow
                  title={section.title}
                  items={section.items}
                  expanded={Boolean(expandedSections[section.id])}
                  onToggleExpand={() => setExpandedSections((prev) => ({
                    ...prev,
                    [section.id]: !prev[section.id],
                  }))}
                  onSelectActor={onSelectActor}
                />
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
