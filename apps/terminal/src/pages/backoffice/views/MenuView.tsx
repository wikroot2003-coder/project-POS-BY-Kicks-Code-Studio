import { menuStatusMeta, menuStockFilters } from "../constants";
import { formatCurrency } from "../utils/format";
import { getMenuStockStatus } from "../utils/orderHelpers";
import type { MenuItemRecord, MenuStockFilter } from "../types";

type MenuSalesEntry = { qty: number; revenue: number };

type MenuViewProps = {
  menuCategories: string[];
  menuLoading: boolean;
  menuError: string;
  menuCategoryFilter: string;
  onMenuCategoryFilterChange: (value: string) => void;
  menuStockFilter: MenuStockFilter;
  onMenuStockFilterChange: (value: MenuStockFilter) => void;
  sortedMenuItems: MenuItemRecord[];
  menuSales: Map<string, MenuSalesEntry>;
  totalSoldQty: number;
  lowStockCount: number;
  onOpenCategoryModal: () => void;
  onOpenNewMenu: () => void;
  onOpenEditMenu: (item: MenuItemRecord) => void;
  onAdjustStock: (item: MenuItemRecord) => void;
  onToggleSoldOut: (item: MenuItemRecord) => void;
};

export default function MenuView({
  menuCategories,
  menuLoading,
  menuError,
  menuCategoryFilter,
  onMenuCategoryFilterChange,
  menuStockFilter,
  onMenuStockFilterChange,
  sortedMenuItems,
  menuSales,
  totalSoldQty,
  lowStockCount,
  onOpenCategoryModal,
  onOpenNewMenu,
  onOpenEditMenu,
  onAdjustStock,
  onToggleSoldOut
}: MenuViewProps) {
  return (
    <>
      <section className="bo-panel bo-menu-panel">
        <div className="bo-menu-header">
          <div>
            <div className="bo-panel-title">เมนู & สินค้า</div>
            <div className="bo-panel-sub">จัดการรายการอาหาร ราคา หมวดหมู่ และสต็อก</div>
          </div>
          <div className="bo-menu-actions">
            <button
              type="button"
              className="bo-btn ghost"
              onClick={onOpenCategoryModal}
            >
              จัดการหมวดหมู่
            </button>
            <button type="button" className="bo-btn" onClick={onOpenNewMenu}>
              + เพิ่มเมนูใหม่
            </button>
          </div>
        </div>

        <div className="bo-menu-filters">
          <div className="bo-filter-group">
            <span className="bo-filter-label">หมวดหมู่</span>
            <select
              className="bo-select"
              value={menuCategoryFilter}
              onChange={(e) => onMenuCategoryFilterChange(e.target.value)}
            >
              <option value="all">ทั้งหมด</option>
              {menuCategories.map((category) => (
                <option key={category} value={category}>{category}</option>
              ))}
            </select>
          </div>
          <div className="bo-filter-group">
            <span className="bo-filter-label">สถานะสต็อก</span>
            <select
              className="bo-select"
              value={menuStockFilter}
              onChange={(e) => onMenuStockFilterChange(e.target.value as MenuStockFilter)}
            >
              {menuStockFilters.map((filter) => (
                <option key={filter.id} value={filter.id}>{filter.label}</option>
              ))}
            </select>
          </div>
          <div className="bo-menu-summary">
            พบ {sortedMenuItems.length} รายการ • ขายแล้ว {totalSoldQty} จาน • ใกล้หมด {lowStockCount} รายการ
          </div>
        </div>

        <div className="bo-table-wrap">
          <table className="bo-table bo-menu-table">
            <thead>
              <tr>
                <th>เมนู</th>
                <th>หมวดหมู่</th>
                <th className="bo-right">ราคา</th>
                <th className="bo-center">ขายวันนี้</th>
                <th className="bo-center">สต็อก</th>
                <th className="bo-center">สถานะ</th>
                <th className="bo-center">Modifiers</th>
                <th className="bo-center">การกระทำ</th>
              </tr>
            </thead>
            <tbody>
              {sortedMenuItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="bo-empty">
                    {menuLoading ? "กำลังโหลดเมนู..." : menuError || "ไม่พบเมนูที่ตรงกับตัวกรอง"}
                  </td>
                </tr>
              ) : (
                sortedMenuItems.map((item) => {
                  const status = getMenuStockStatus(item);
                  const meta = menuStatusMeta[status];
                  const salesEntry = menuSales.get(item.id);
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="bo-product">
                          <div className="bo-product-icon">{item.image}</div>
                          <div>
                            <div className="bo-product-name">{item.name}</div>
                            <div className="bo-product-sub">{item.desc}</div>
                          </div>
                        </div>
                      </td>
                      <td>{item.category}</td>
                      <td className="bo-right">{formatCurrency(item.priceInclVat)}</td>
                      <td className="bo-center">{salesEntry?.qty ?? 0}</td>
                      <td className="bo-center">
                        {item.stockTracking ? (
                          <div className="bo-menu-stock">
                            <div className="bo-menu-stock-value">{item.stock}</div>
                            <div className="bo-menu-stock-sub">Low {item.lowStock}</div>
                          </div>
                        ) : (
                          <span className="bo-menu-stock-off">ไม่ตัดสต็อก</span>
                        )}
                      </td>
                      <td className="bo-center">
                        <span className={`bo-menu-status ${meta.tone}`}>{meta.label}</span>
                      </td>
                      <td className="bo-center">
                        {item.modifiers.length > 0 ? `${item.modifiers.length} กลุ่ม` : "ไม่มี"}
                      </td>
                      <td className="bo-center">
                        <div className="bo-order-actions">
                          <button
                            type="button"
                            className="bo-action-btn"
                            onClick={() => onOpenEditMenu(item)}
                          >
                            แก้ไข
                          </button>
                          <button
                            type="button"
                            className="bo-action-btn ghost"
                            onClick={() => onAdjustStock(item)}
                            disabled={!item.stockTracking}
                          >
                            ปรับสต็อก
                          </button>
                          <button
                            type="button"
                            className="bo-action-btn ghost"
                            onClick={() => onToggleSoldOut(item)}
                          >
                            {item.soldOut ? "เปิดขาย" : "ปิดขายวันนี้"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
