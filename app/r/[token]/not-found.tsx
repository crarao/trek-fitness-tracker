export default function ReceiptNotFound() {
  return (
    <main data-testid="page-receipt-missing" className="min-h-screen bg-gray-50 flex items-center justify-center px-6 text-center">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Receipt not found</h1>
        <p className="mt-2 text-sm text-gray-600">Check that the whole link was opened, or ask for it to be sent again.</p>
      </div>
    </main>
  )
}
