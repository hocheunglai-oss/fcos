const LINE_ITEM_UOM_FIELD_NAMES = [
  'UOM__c',
  'UoM__c',
  'Unit_of_Measure__c',
  'Unit_Of_Measure__c',
  'Quantity_UOM__c',
  'Quantity_Unit__c',
];

const PRODUCT_UOM_FIELD_NAMES = [
  'QuantityUnitOfMeasure',
  ...LINE_ITEM_UOM_FIELD_NAMES,
];

const UOM_FIELD_LABELS = new Set([
  'uom',
  'unit of measure',
  'quantity uom',
  'quantity unit',
  'quantity unit of measure',
]);

export const LSMGO_MT_PER_KL = 0.85;
export const HSFO_VLSFO_MT_PER_KL = 0.98;

function finiteNumber(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function nestedValue(record, path) {
  return String(path || '')
    .split('.')
    .filter(Boolean)
    .reduce((value, key) => value?.[key], record);
}

function normalizedUomToken(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ');
}

export function dashboardMtPerKl(productFamily) {
  const family = normalizedUomToken(productFamily);
  return family === 'HSFO' || family === 'VLSFO'
    ? HSFO_VLSFO_MT_PER_KL
    : LSMGO_MT_PER_KL;
}

export function findDashboardUomField(fields, scope = 'lineItem') {
  const availableFields = Array.isArray(fields) ? fields : [];
  const preferredNames = scope === 'product' ? PRODUCT_UOM_FIELD_NAMES : LINE_ITEM_UOM_FIELD_NAMES;
  for (const name of preferredNames) {
    const match = availableFields.find((field) => field?.name === name);
    if (match) return match.name;
  }
  const labelMatch = availableFields.find((field) => UOM_FIELD_LABELS.has(
    String(field?.label || '').trim().toLowerCase(),
  ));
  return labelMatch?.name || null;
}

export function normalizeDashboardVolume(quantity, uom, {
  fallbackUnit = 'MT',
  productFamily = '',
} = {}) {
  const numericQuantity = finiteNumber(quantity);
  const token = normalizedUomToken(uom) || normalizedUomToken(fallbackUnit);
  const mtPerKl = dashboardMtPerKl(productFamily);

  if (['L', 'LTR', 'LITRE', 'LITRES', 'LITER', 'LITERS'].includes(token)) {
    return {
      quantity: numericQuantity == null ? null : (numericQuantity / 1000) * mtPerKl,
      unitOfMeasure: 'MT',
    };
  }
  if (['KL', 'KILOLITRE', 'KILOLITRES', 'KILOLITER', 'KILOLITERS'].includes(token)) {
    return {
      quantity: numericQuantity == null ? null : numericQuantity * mtPerKl,
      unitOfMeasure: 'MT',
    };
  }
  if (['CBM', 'M3', 'M³', 'CUBIC METER', 'CUBIC METERS', 'CUBIC METRE', 'CUBIC METRES'].includes(token)) {
    return {
      quantity: numericQuantity == null ? null : numericQuantity * mtPerKl,
      unitOfMeasure: 'MT',
    };
  }
  if (['MT', 'M/T', 'T', 'TON', 'TONS', 'TONNE', 'TONNES', 'METRIC TON', 'METRIC TONS', 'METRIC TONNE', 'METRIC TONNES'].includes(token)) {
    return {
      quantity: numericQuantity,
      unitOfMeasure: 'MT',
    };
  }
  return {
    quantity: numericQuantity,
    unitOfMeasure: token || fallbackUnit,
  };
}

export function resolveDashboardItemUom(item, {
  lineItemUomField = null,
  productUomField = null,
} = {}) {
  const lineItemUom = lineItemUomField ? nestedValue(item, lineItemUomField) : null;
  if (String(lineItemUom || '').trim()) return lineItemUom;
  const productUom = productUomField
    ? nestedValue(item, `Product__r.${productUomField}`)
    : null;
  return String(productUom || '').trim() ? productUom : null;
}

export function dashboardLineItemVolume(item, stemHasDelivery, {
  lineItemUomField = null,
  productUomField = null,
  fallbackQuantity = 0,
  productFamily = '',
} = {}) {
  const explicitUom = resolveDashboardItemUom(item, { lineItemUomField, productUomField });
  if (!explicitUom) {
    const normalized = normalizeDashboardVolume(fallbackQuantity, 'MT', { productFamily });
    return {
      ...normalized,
      minimum: normalized.quantity,
      maximum: normalized.quantity,
      isRange: false,
    };
  }

  const deliveredQuantity = finiteNumber(item?.Quantity_Delivered_Per_BDN__c);
  const orderedNativeQuantities = stemHasDelivery
    ? [deliveredQuantity, finiteNumber(item?.Quantity__c)]
    : [finiteNumber(item?.Quantity__c), deliveredQuantity];
  const minimumSource = orderedNativeQuantities.find((value) => value != null);
  const packageUnit = normalizedUomToken(explicitUom);
  if (packageUnit === 'PAIL' || packageUnit === 'PAILS') {
    const mass = finiteNumber(item?.Quantity_in_MT__c);
    // Salesforce calculates this field from the BDN quantity only for the exact PAIL value.
    if (stemHasDelivery && deliveredQuantity != null && item?.Unit_of_Measure__c === 'PAIL' && mass != null) {
      return { quantity: mass, unitOfMeasure: 'MT', minimum: mass, maximum: mass, isRange: false };
    }
    const maximum = !stemHasDelivery && item?.Is_Quantity_Range__c
      ? finiteNumber(item?.Quantity_Max__c)
      : null;
    const minimum = minimumSource ?? null;
    const isRange = minimum != null && maximum != null;
    const quantity = isRange ? (minimum + maximum) / 2 : minimum;
    const forecastPackageCount = finiteNumber(item?.QLIK_Quantity__c);
    const forecastMass = finiteNumber(item?.QLIK_Quantity_in_MT__c);
    // Use Salesforce's forecast mass only for the same package count this Dashboard reports.
    if (!stemHasDelivery && item?.Unit_of_Measure__c === 'PAIL' && quantity != null
      && forecastPackageCount != null && Math.abs(forecastPackageCount - quantity) < 1e-9
      && forecastMass != null && Math.sign(forecastMass) === Math.sign(quantity)) {
      return { quantity: forecastMass, unitOfMeasure: 'MT', minimum: forecastMass, maximum: forecastMass, isRange: false };
    }
    return {
      quantity,
      unitOfMeasure: packageUnit,
      minimum,
      maximum: isRange ? maximum : minimum,
      isRange,
    };
  }
  if (minimumSource == null) {
    const metricTonQuantity = finiteNumber(item?.Quantity_in_MT__c) ?? finiteNumber(fallbackQuantity) ?? 0;
    const normalized = normalizeDashboardVolume(metricTonQuantity, 'MT', { productFamily });
    return {
      ...normalized,
      minimum: normalized.quantity,
      maximum: normalized.quantity,
      isRange: false,
    };
  }
  const maximumSource = !stemHasDelivery && item?.Is_Quantity_Range__c
    ? finiteNumber(item?.Quantity_Max__c)
    : null;
  const minimum = normalizeDashboardVolume(minimumSource, explicitUom, { productFamily });
  const maximum = maximumSource == null
    ? null
    : normalizeDashboardVolume(maximumSource, explicitUom, { productFamily });
  if (minimum.unitOfMeasure !== 'MT' || (maximum && maximum.unitOfMeasure !== 'MT')) {
    const metricTonQuantity = finiteNumber(item?.Quantity_in_MT__c) ?? finiteNumber(fallbackQuantity) ?? 0;
    const normalized = normalizeDashboardVolume(metricTonQuantity, 'MT', { productFamily });
    return {
      ...normalized,
      minimum: normalized.quantity,
      maximum: normalized.quantity,
      isRange: false,
    };
  }
  const isRange = maximum?.quantity != null && minimum.quantity != null;

  return {
    quantity: isRange ? (minimum.quantity + maximum.quantity) / 2 : minimum.quantity,
    unitOfMeasure: minimum.unitOfMeasure,
    minimum: minimum.quantity,
    maximum: maximum?.quantity ?? minimum.quantity,
    isRange,
  };
}

export function dashboardMetricTonQuantity(volume) {
  return normalizedUomToken(volume?.unitOfMeasure) === 'MT'
    ? finiteNumber(volume?.quantity)
    : null;
}

export function addDashboardMetricTonQuantity(total, quantity) {
  const numericTotal = finiteNumber(total);
  const numericQuantity = finiteNumber(quantity);
  return numericTotal == null || numericQuantity == null ? null : numericTotal + numericQuantity;
}

export function dashboardVolumeLabel(volume) {
  const format = (value) => Number(value || 0).toLocaleString('en-US', {
    maximumFractionDigits: 3,
  });
  if (volume?.isRange) {
    return `${format(volume.minimum)}-${format(volume.maximum)} ${volume.unitOfMeasure}`;
  }
  if (volume?.quantity == null && ['PAIL', 'PAILS'].includes(normalizedUomToken(volume?.unitOfMeasure))) {
    return `Unavailable ${volume.unitOfMeasure}`;
  }
  return `${format(volume?.quantity)} ${volume?.unitOfMeasure || 'MT'}`;
}
