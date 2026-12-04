type Props = { page: number; total: number; onPageChange: (page: number) => void }

export function ContractPagination({ page, total, onPageChange }: Props) {
  if (total <= 1) return null

  const middle = Math.min(Math.max(2, page - 1), total - 3)
  const pages = total <= 7
    ? Array.from({ length: total }, (_, index) => index + 1)
    : [1, middle, middle + 1, middle + 2, total]

  return (
    <nav aria-label="Paginação dos contratos" className="contract-pagination">
      <ol>
        {pages.map((number, index) => (
          <li key={number}>
            {index > 0 && number - pages[index - 1] > 1 ? <span aria-hidden="true">…</span> : null}
            <button
              aria-current={page === number ? 'page' : undefined}
              aria-label={`Página ${number}`}
              onClick={() => onPageChange(number)}
              type="button"
            >
              {number}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}
