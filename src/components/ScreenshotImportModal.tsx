import React, { useCallback, useRef, useState } from 'react';
import { usePortfolio } from '../store/PortfolioContext';
import { Button } from './ui/button';
import { Dialog, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { Input } from './ui/input';
import { Select } from './ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Upload, Image, AlertCircle, CheckCircle, HelpCircle, Loader2, ScanLine, Camera } from 'lucide-react';
import { extractAssetsFromScreenshots, type ExtractedAsset } from '../lib/screenshotImport';
import type { Asset } from '../store/db';

type MatchAction = 'add_new' | 'update';
type QuantityStrategy = 'replace' | 'add';

interface ImportCandidate {
  id: string;
  extracted: ExtractedAsset;
  excluded: boolean;
  matchAction: MatchAction;
  quantityStrategy: QuantityStrategy;
  matchedAsset: Asset | null;
  matchConfidence: 'exact' | 'fuzzy' | 'none';
}

function findBestMatch(
  extracted: ExtractedAsset,
  existingAssets: Asset[],
): { asset: Asset; confidence: 'exact' | 'fuzzy' } | null {
  const normalizedName = extracted.name.toLowerCase().trim();
  const normalizedTicker = (extracted.ticker || '').toLowerCase().trim();

  for (const asset of existingAssets) {
    const assetName = asset.name.toLowerCase().trim();
    const assetTicker = (asset.ticker || '').toLowerCase().trim();

    if (normalizedTicker && assetTicker && normalizedTicker === assetTicker) {
      return { asset, confidence: 'exact' };
    }

    if (normalizedName && assetName && normalizedName === assetName) {
      return { asset, confidence: 'exact' };
    }
  }

  for (const asset of existingAssets) {
    const assetName = asset.name.toLowerCase().trim();
    if (normalizedName && assetName && (normalizedName.includes(assetName) || assetName.includes(normalizedName))) {
      return { asset, confidence: 'fuzzy' };
    }
  }

  return null;
}

interface ScreenshotImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ScreenshotImportModal({ open, onOpenChange }: ScreenshotImportModalProps) {
  const { assets, addAsset, importAssets } = usePortfolio();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const reset = useCallback(() => {
    setFiles([]);
    setCandidates([]);
    setErrors([]);
    setIsProcessing(false);
    setIsCommitting(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    setFiles((prev) => [...prev, ...selected]);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped: File[] = Array.from(e.dataTransfer.files || []);
    const imageFiles = dropped.filter((f) =>
      ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'].includes(f.type) ||
      f.name.match(/\.(png|jpe?g|webp|heic|heif)$/i),
    );
    if (imageFiles.length > 0) {
      setFiles((prev) => [...prev, ...imageFiles]);
    }
  }, []);

  const removeFile = useCallback((index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleExtract = useCallback(async () => {
    if (files.length === 0) return;
    setIsProcessing(true);
    setErrors([]);
    setCandidates([]);

    try {
      const result = await extractAssetsFromScreenshots(files, (progress) => {
        if (progress.status === 'error') {
          setErrors((prev) => [...prev, progress.message]);
        }
      });

      if (result.errors.length > 0) {
        setErrors(result.errors);
      }

      const existingManualAssets = assets.filter((a) => !a.sourceManaged);
      const mapped: ImportCandidate[] = result.candidates.map((extracted, index) => {
        const match = findBestMatch(extracted, existingManualAssets);
        return {
          id: `candidate-${Date.now()}-${index}`,
          extracted,
          excluded: false,
          matchAction: match ? 'update' : 'add_new',
          quantityStrategy: 'replace',
          matchedAsset: match?.asset || null,
          matchConfidence: match?.confidence || 'none',
        };
      });

      setCandidates(mapped);
    } catch (error) {
      setErrors((prev) => [...prev, error instanceof Error ? error.message : 'Extraction failed.']);
    } finally {
      setIsProcessing(false);
    }
  }, [files, assets]);

  const updateCandidate = useCallback((id: string, updates: Partial<ImportCandidate>) => {
    setCandidates((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
  }, []);

  const updateExtractedField = useCallback(<K extends keyof ExtractedAsset>(
    id: string,
    field: K,
    value: ExtractedAsset[K],
  ) => {
    setCandidates((prev) => prev.map((c) =>
      c.id === id ? { ...c, extracted: { ...c.extracted, [field]: value } } : c,
    ));
  }, []);

  const toggleExcluded = useCallback((id: string) => {
    setCandidates((prev) => prev.map((c) =>
      c.id === id ? { ...c, excluded: !c.excluded } : c,
    ));
  }, []);

  const handleCommit = useCallback(async () => {
    setIsCommitting(true);
    try {
      const selected = candidates.filter(
        (c) => !c.excluded && (c.matchAction === 'add_new' || (c.matchAction === 'update' && c.matchedAsset)),
      );
      const newAssets: Asset[] = [];
      const updatedAssets: Asset[] = [...assets];

      for (const candidate of selected) {
        const { extracted } = candidate;

        const quantity = Number.isFinite(extracted.quantity) ? extracted.quantity : 0;
        const price = Number.isFinite(extracted.price) ? extracted.price : 0;
        const costBasis = quantity * price;

        const currency = (extracted.currency === 'INR' || extracted.currency === 'USD')
          ? extracted.currency
          : (extracted.country === 'India' ? 'INR' : 'CAD') as Asset['currency'];
        const country = (extracted.country === 'India' || extracted.country === 'Canada')
          ? extracted.country
          : currency === 'INR' ? 'India' : 'Canada';
        const assetClass = extracted.assetClass || 'Other';

        if (candidate.matchAction === 'add_new') {
          newAssets.push({
            id: crypto.randomUUID(),
            name: extracted.name,
            ticker: extracted.ticker || undefined,
            quantity,
            costBasis,
            currency,
            owner: '',
            country: country as Asset['country'],
            assetClass,
            autoUpdate: Boolean(extracted.ticker),
            currentPrice: price > 0 ? price : undefined,
            lastUpdated: Date.now(),
            purchaseDate: undefined,
            holdingPlatform: undefined,
            comments: undefined,
          });
        } else if (candidate.matchAction === 'update' && candidate.matchedAsset) {
          const existing = updatedAssets.find((a) => a.id === candidate.matchedAsset!.id);
          if (existing) {
            const existingQty = Number.isFinite(existing.quantity) ? existing.quantity : 0;
            const mergeQty = candidate.quantityStrategy === 'add'
              ? existingQty + quantity
              : quantity;
            const newCostBasis = candidate.quantityStrategy === 'add'
              ? existing.costBasis + costBasis
              : costBasis;

            updatedAssets[updatedAssets.indexOf(existing)] = {
              ...existing,
              quantity: mergeQty,
              costBasis: newCostBasis > 0 ? newCostBasis : existing.costBasis,
              currentPrice: price > 0 ? price : existing.currentPrice,
              lastUpdated: Date.now(),
            };
          }
        }
      }

      const finalAssets = [...updatedAssets.filter((a) => !newAssets.some((n) => n.id === a.id)), ...newAssets];
      await importAssets(finalAssets);
      reset();
      onOpenChange(false);
    } catch (error) {
      setErrors((prev) => [...prev, error instanceof Error ? error.message : 'Commit failed.']);
    } finally {
      setIsCommitting(false);
    }
  }, [candidates, assets, importAssets, reset, onOpenChange]);

  const newCount = candidates.filter((c) => !c.excluded && c.matchAction === 'add_new').length;
  const updateCount = candidates.filter((c) => !c.excluded && c.matchAction === 'update' && c.matchedAsset).length;
  const excludedCount = candidates.filter((c) => c.excluded).length;
  const approvedCount = candidates.length - excludedCount;
  const totalImportable = newCount + updateCount;

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!isProcessing && !isCommitting) { onOpenChange(value); if (!value) reset(); } }}>
      <DialogHeader className="border-b border-line pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-track">
            <ScanLine className="h-5 w-5 text-ink" />
          </div>
          <div>
            <DialogTitle className="text-xl font-bold text-ink">Screenshot Import</DialogTitle>
            <DialogDescription className="text-sm text-mute mt-0.5">
              Upload screenshots of broker holdings or transaction receipts. AI extracts asset data for import.
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div className="space-y-5">
        {candidates.length === 0 && !isProcessing && (
          <>
            <div
              className={`relative rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
                isDragOver
                  ? 'border-action bg-soft '
                  : 'border-field hover:border-field '
              }`}
              onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
            >
              <div className="flex flex-col items-center gap-3">
                <div className="p-3 rounded-full bg-track">
                  <Camera className="h-8 w-8 text-mute" />
                </div>
                <div>
                  <p className="text-sm font-medium text-ink">
                    Drop screenshots here, or click to browse
                  </p>
                  <p className="text-xs text-mute mt-1">
                    PNG, JPEG, WebP, HEIC — up to 20MB each
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
                  multiple
                  className="hidden"
                  onChange={handleFileSelect}
                  aria-label="Upload screenshot files"
                />
                <Button
                  variant="outline"
                  className="rounded-full"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="mr-2 h-4 w-4" />
                  Select Files
                </Button>
              </div>
            </div>

            {files.length > 0 && (
              <div className="space-y-2">
                <div className="text-sm font-medium text-ink">
                  Selected files ({files.length})
                </div>
                <div className="flex flex-wrap gap-2">
                  {files.map((file, index) => (
                    <div
                      key={`${file.name}-${index}`}
                      className="flex items-center gap-2 rounded-xl bg-track px-3 py-2 text-sm"
                    >
                      <Image className="h-4 w-4 text-mute shrink-0" />
                      <span className="text-ink truncate max-w-[200px]">{file.name}</span>
                      <button
                        className="text-mute hover:text-loss ml-1"
                        onClick={() => removeFile(index)}
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-3">
              <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                className="rounded-full bg-action text-on-action hover:bg-action-strong"
                disabled={files.length === 0}
                onClick={handleExtract}
              >
                <ScanLine className="mr-2 h-4 w-4" />
                Extract Assets from Screenshots
              </Button>
            </div>
          </>
        )}

        {isProcessing && (
          <div className="flex flex-col items-center justify-center py-12 gap-4">
            <Loader2 className="h-10 w-10 animate-spin text-mute" />
            <div className="text-center">
              <p className="text-sm font-medium text-ink">AI is analyzing your screenshots...</p>
              <p className="text-xs text-mute mt-1">
                Gemini Vision is extracting asset names, quantities, and prices
              </p>
            </div>
          </div>
        )}

        {candidates.length > 0 && (
          <>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <CheckCircle className="h-5 w-5 text-link" />
                <span className="text-sm font-medium text-ink">
                  Found {candidates.length} asset{candidates.length !== 1 ? 's' : ''}
                </span>
                {excludedCount > 0 && (
                  <span className="rounded-full bg-track px-2.5 py-0.5 text-xs font-medium text-mute">
                    {approvedCount} approved
                  </span>
                )}
                {newCount > 0 && (
                  <span className="rounded-full bg-soft px-2.5 py-0.5 text-xs font-medium text-link">
                    {newCount} new
                  </span>
                )}
                {updateCount > 0 && (
                  <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-medium text-warn">
                    {updateCount} matches
                  </span>
                )}
              </div>
              <div className="text-xs text-mute">
                Review each candidate before importing
              </div>
            </div>

            <div className="rounded-xl border border-line overflow-hidden">
              <div className="max-h-[500px] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-page">
                      <TableHead className="text-xs w-10">
                        <span className="sr-only">Include</span>
                      </TableHead>
                      <TableHead className="text-xs">Name</TableHead>
                      <TableHead className="text-xs">Ticker</TableHead>
                      <TableHead className="text-xs text-right w-20">Qty</TableHead>
                      <TableHead className="text-xs text-right w-20">Price</TableHead>
                      <TableHead className="text-xs w-20">Currency</TableHead>
                      <TableHead className="text-xs">Class</TableHead>
                      <TableHead className="text-xs w-20">Conf.</TableHead>
                      <TableHead className="text-xs w-24">Match</TableHead>
                      <TableHead className="text-xs w-28">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {candidates.map((candidate) => {
                      const { extracted } = candidate;
                      const confidencePct = Math.round(extracted.confidence * 100);
                      const confColor = confidencePct >= 80
                        ? 'text-link '
                        : confidencePct >= 50
                          ? 'text-warn '
                          : 'text-loss ';

                      const hasWarnings = extracted.warnings.length > 0;

                      return (
                        <TableRow
                          key={candidate.id}
                          className={`${
                            candidate.excluded
                              ? 'opacity-40 bg-page '
                              : 'hover:bg-page '
                          }`}
                        >
                          <TableCell>
                            <input
                              type="checkbox"
                              checked={!candidate.excluded}
                              onChange={() => toggleExcluded(candidate.id)}
                              className="h-4 w-4 rounded border-field text-link focus:ring-action cursor-pointer"
                              aria-label={candidate.excluded ? `Include ${extracted.name}` : `Exclude ${extracted.name}`}
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              value={extracted.name}
                              onChange={(e) => updateExtractedField(candidate.id, 'name', e.target.value)}
                              className="h-8 text-sm min-w-[120px]"
                              aria-label={`Name for ${extracted.name}`}
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              value={extracted.ticker || ''}
                              onChange={(e) => updateExtractedField(candidate.id, 'ticker', e.target.value || undefined)}
                              className="h-8 text-sm font-mono min-w-[80px]"
                              placeholder="—"
                              aria-label={`Ticker for ${extracted.name}`}
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number"
                              step="any"
                              value={Number.isFinite(extracted.quantity) ? extracted.quantity : ''}
                              onChange={(e) => {
                                // An emptied field stays empty while typing; the import treats it as 0.
                                const val = parseFloat(e.target.value);
                                updateExtractedField(candidate.id, 'quantity', val);
                              }}
                              className="h-8 text-sm font-mono text-right"
                              aria-label={`Quantity for ${extracted.name}`}
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number"
                              step="any"
                              value={Number.isFinite(extracted.price) ? extracted.price : ''}
                              onChange={(e) => {
                                const val = e.target.value === '' ? undefined : parseFloat(e.target.value);
                                updateExtractedField(candidate.id, 'price', val !== undefined && Number.isFinite(val) ? val : undefined);
                              }}
                              className="h-8 text-sm font-mono text-right"
                              aria-label={`Price for ${extracted.name}`}
                            />
                          </TableCell>
                          <TableCell>
                            <Select
                              value={extracted.currency || 'CAD'}
                              onChange={(e) => updateExtractedField(candidate.id, 'currency', e.target.value || undefined)}
                              className="h-8 text-xs"
                              aria-label={`Currency for ${extracted.name}`}
                            >
                              <option value="CAD">CAD</option>
                              <option value="INR">INR</option>
                              <option value="USD">USD</option>
                            </Select>
                          </TableCell>
                          <TableCell>
                            <Input
                              value={extracted.assetClass || ''}
                              onChange={(e) => updateExtractedField(candidate.id, 'assetClass', e.target.value || undefined)}
                              className="h-8 text-sm min-w-[90px]"
                              placeholder="Other"
                              aria-label={`Holding type for ${extracted.name}`}
                            />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <span className={`text-xs font-mono font-medium ${confColor}`}>
                                {confidencePct}%
                              </span>
                              {hasWarnings && (
                                <AlertCircle className="h-3.5 w-3.5 text-warn shrink-0" title={extracted.warnings.join('; ')} />
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            {candidate.matchConfidence === 'exact' && (
                              <div className="flex items-center gap-1.5">
                                <CheckCircle className="h-3.5 w-3.5 text-link shrink-0" />
                                <span className="text-xs text-link truncate max-w-[80px]">{candidate.matchedAsset?.name || 'Matched'}</span>
                              </div>
                            )}
                            {candidate.matchConfidence === 'fuzzy' && (
                              <div className="flex items-center gap-1.5">
                                <HelpCircle className="h-3.5 w-3.5 text-warn shrink-0" />
                                <span className="text-xs text-warn truncate max-w-[80px]">{candidate.matchedAsset?.name || 'Fuzzy'}</span>
                              </div>
                            )}
                            {candidate.matchConfidence === 'none' && (
                              <div className="flex items-center gap-1.5">
                                <AlertCircle className="h-3.5 w-3.5 text-mute shrink-0" />
                                <span className="text-xs text-mute">New</span>
                              </div>
                            )}
                          </TableCell>
                          <TableCell>
                            <Select
                              value={candidate.matchAction}
                              onChange={(e) => updateCandidate(candidate.id, { matchAction: e.target.value as MatchAction })}
                              className="h-8 text-xs min-w-[100px]"
                              aria-label={`Action for ${extracted.name}`}
                            >
                              <option value="add_new">Add new</option>
                              {candidate.matchedAsset && (
                                <option value="update">Update</option>
                              )}
                            </Select>
                            {candidate.matchAction === 'update' && candidate.matchedAsset && (
                              <Select
                                value={candidate.quantityStrategy}
                                onChange={(e) => updateCandidate(candidate.id, { quantityStrategy: e.target.value as QuantityStrategy })}
                                className="h-8 text-xs min-w-[80px] mt-1"
                                aria-label={`Strategy for ${extracted.name}`}
                              >
                                <option value="replace">Replace</option>
                                <option value="add">Add to</option>
                              </Select>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>

            {candidates.some((c) => c.extracted.warnings.length > 0) && (
              <div className="rounded-xl border border-warn/30 bg-warn-soft p-3">
                <p className="text-xs font-medium text-warn mb-1">Warnings</p>
                {candidates.filter((c) => c.extracted.warnings.length > 0).map((c) => (
                  c.extracted.warnings.map((w, i) => (
                    <p key={`${c.id}-warn-${i}`} className="text-xs text-warn">
                      {c.extracted.name}: {w}
                    </p>
                  ))
                ))}
              </div>
            )}

            <div className="flex justify-between items-center pt-2 border-t border-line">
              <div className="text-xs text-mute">
                {excludedCount > 0
                  ? `${totalImportable} of ${approvedCount} approved will be imported`
                  : `${totalImportable} candidate${totalImportable !== 1 ? 's' : ''} will be imported`}
                {excludedCount > 0 && (
                  <span className="ml-2 text-mute">
                    ({excludedCount} excluded)
                  </span>
                )}
              </div>
              <div className="flex gap-3">
                <Button variant="outline" className="rounded-full" onClick={reset}>
                  Start over
                </Button>
                <Button
                  className="rounded-full bg-action text-on-action hover:bg-action-strong"
                  disabled={isCommitting || totalImportable === 0}
                  onClick={handleCommit}
                >
                  {isCommitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Importing...
                    </>
                  ) : (
                    <>
                      <Upload className="mr-2 h-4 w-4" />
                      Import {totalImportable} Asset{totalImportable !== 1 ? 's' : ''}
                    </>
                  )}
                </Button>
              </div>
            </div>
          </>
        )}

        {errors.length > 0 && (
          <div className="rounded-xl border border-loss/30 bg-loss-soft p-3">
            <p className="text-xs font-medium text-loss mb-1">Errors</p>
            {errors.map((error, index) => (
              <p key={`err-${index}`} className="text-xs text-loss">{error}</p>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
