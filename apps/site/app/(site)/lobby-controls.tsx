import { filters } from "@monyo-markets/contract/lobby-display";

export function MarketFilters({ counts }: { counts: Record<(typeof filters)[number][0], number> }) {
  return <div className="chips" role="radiogroup" aria-label="Filter markets">
    {filters.map(([name, label]) => <label key={name} className={name === "soon" ? "chip chip-soon" : "chip"}>
      <input type="radio" name="market-filter" id={`filter-${name}`} defaultChecked={name === "all"} />
      {`${label} `}<b>{counts[name]}</b>
    </label>)}
  </div>;
}
