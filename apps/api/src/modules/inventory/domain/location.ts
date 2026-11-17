export interface StockLocation {
  id: string;
  code: string;
  name: string;
}

export interface NewStockLocation {
  code: string;
  name: string;
}

export interface LocationPage {
  locations: StockLocation[];
  nextCursor: string | null;
}
