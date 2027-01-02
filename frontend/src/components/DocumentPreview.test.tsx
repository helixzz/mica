import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api'
import { apiError, setupStaticPopups, stubObjectUrls } from '@/test/antd'
import { renderWithProviders } from '@/test/utils'

import { DocumentPreview, type DocumentPreviewProps } from './DocumentPreview'

setupStaticPopups()

let urls: ReturnType<typeof stubObjectUrls>
const fetchMock = vi.fn()

beforeEach(() => {
  vi.restoreAllMocks()
  urls = stubObjectUrls('blob:doc')
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(api, 'getDocumentDownloadUrl').mockResolvedValue({
    download_url: '/files/one-time',
    expires_in: 60,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function answer(contentType: string | null, status = 200) {
  fetchMock.mockResolvedValue({
    ok: status < 400,
    status,
    headers: { get: () => contentType },
    blob: async () => new Blob(['data']),
  })
}

function setup(props: Partial<DocumentPreviewProps>) {
  const all = { open: true, documentId: 'doc-1', title: 'file', onClose: vi.fn(), ...props }
  return renderWithProviders(<DocumentPreview {...all} />)
}

describe('DocumentPreview', () => {
  it('shows a PDF from a one-time link and downloads it under its own name', async () => {
    answer('application/pdf')
    const { unmount } = setup({ title: 'invoice.pdf' })

    expect(await screen.findByTitle('invoice.pdf')).toHaveAttribute('src', 'blob:doc')
    expect(api.getDocumentDownloadUrl).toHaveBeenCalledWith('doc-1')
    expect(fetchMock).toHaveBeenCalledWith('/files/one-time')

    let saved: { href: string; name: string } | null = null
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved = { href: this.href, name: this.download }
    })
    fireEvent.click(screen.getByRole('button', { name: /common\.download/ }))
    expect(saved).toEqual({ href: 'blob:doc', name: 'invoice.pdf' })

    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    fireEvent.click(screen.getByRole('button', { name: /新窗口打开|common\.open_new_tab/ }))
    expect(open).toHaveBeenCalledWith('blob:doc', '_blank', 'noopener,noreferrer')

    // The link was single use, so the copy must not be freed before this point.
    expect(urls.revokeObjectURL).not.toHaveBeenCalled()
    unmount()
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:doc')
  })

  it('shows an image as an image', async () => {
    answer(null)
    setup({ title: 'receipt.PNG', contentType: 'application/octet-stream' })

    expect(await screen.findByRole('img', { name: 'receipt.PNG' })).toHaveAttribute(
      'src',
      'blob:doc',
    )
  })

  it('offers a download for a format it cannot show', async () => {
    answer('application/vnd.ms-excel')
    setup({ title: 'form.xls' })

    expect(await screen.findAllByRole('button', { name: /common\.download/ })).toHaveLength(2)
    expect(screen.queryByTitle('form.xls')).not.toBeInTheDocument()
  })

  it.each([
    ['the link is refused', () => {
      vi.mocked(api.getDocumentDownloadUrl).mockRejectedValue(apiError(403, 'Not allowed'))
      return /Not allowed/
    }],
    ['the file is gone', () => {
      answer(null, 404)
      return /HTTP 404/
    }],
  ])('says so instead of showing an empty viewer when %s', async (_name, arrange) => {
    const text = arrange()
    setup({ title: 'invoice.pdf' })

    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByTitle('invoice.pdf')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /common\.download/ })).not.toBeInTheDocument()
  })

  it('uses a direct URL when there is no document id, and asks for nothing while closed', async () => {
    answer('application/pdf')
    const { rerender } = setup({ documentId: null, url: '/direct/file', title: 'a.pdf', open: false })
    expect(fetchMock).not.toHaveBeenCalled()

    rerender(
      <DocumentPreview open documentId={null} url="/direct/file" title="a.pdf" onClose={vi.fn()} />,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/direct/file'))
    expect(api.getDocumentDownloadUrl).not.toHaveBeenCalled()
    expect(await screen.findByTitle('a.pdf')).toBeInTheDocument()
  })
})
