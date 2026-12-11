import saveDisplayedPrices from '@salesforce/apex/FcosTradeCurrencyController.saveDisplayedPrices';

// Inspect the visible review synchronously so a stale or incomplete preview cannot
// fall through to the ordinary USD form submission.
export function pricingSaveRequest(editors, recordId) {
    const sides = [];
    for (const editor of editors) {
        const draft = editor.displayedPriceDraft();
        if (!draft) continue;
        if (draft.recordId !== recordId) throw new Error('Reopen the line to review its prices.');
        const { direction, currencyCode, termsJson, reviewedFingerprint } = draft;
        sides.push({ direction, currencyCode, termsJson, reviewedFingerprint });
    }
    if (!sides.length) return null;
    return { recordId, sidesJson: JSON.stringify(sides) };
}

export async function submitDisplayedPricing(request, editors) {
    try {
        return await saveDisplayedPrices(request);
    } catch (error) {
        await Promise.all(editors.map(editor => editor.refreshDisplayedPrice()));
        throw error;
    }
}
