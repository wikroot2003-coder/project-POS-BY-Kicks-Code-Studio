import { generateBarcodeSVG } from "../../../utils/barcode";
import { formatTime } from "../../../utils/helpers";
import { customerTierMeta } from "../constants";
import { formatCurrency, formatDate } from "../utils/format";
import type { CustomerRecord } from "../types";

type CrmViewProps = {
  crmQuery: string;
  onCrmQueryChange: (query: string) => void;
  sortedCustomers: CustomerRecord[];
  onOpenCustomerModal: () => void;
  onOpenCustomerProfile: (customer: CustomerRecord) => void;
};

export default function CrmView({
  crmQuery,
  onCrmQueryChange,
  sortedCustomers,
  onOpenCustomerModal,
  onOpenCustomerProfile
}: CrmViewProps) {
  return (
    <>
      <section className="bo-panel bo-crm-panel">
        <div className="bo-crm-header">
          <div>
            <div className="bo-panel-title">ลูกค้า (CRM)</div>
            <div className="bo-panel-sub">จัดการสมาชิกและลูกค้า เพื่อทำโปรโมชันหรือสะสมคะแนน</div>
          </div>
          <button type="button" className="bo-btn" onClick={onOpenCustomerModal}>
            + เพิ่มลูกค้าใหม่
          </button>
        </div>

        <div className="bo-crm-toolbar">
          <div className="bo-crm-search">
            <svg viewBox="0 0 24 24" className="bo-search-icon" aria-hidden="true">
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
              <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              placeholder="ค้นหาชื่อ, เบอร์โทร, อีเมล"
              value={crmQuery}
              onChange={(event) => onCrmQueryChange(event.target.value)}
            />
          </div>
          <div className="bo-crm-summary">พบ {sortedCustomers.length} สมาชิก</div>
        </div>

        <div className="bo-table-wrap">
          <table className="bo-table bo-crm-table">
            <thead>
              <tr>
                <th>รหัสสมาชิก</th>
                <th>ชื่อลูกค้า</th>
                <th>เบอร์โทรศัพท์</th>
                <th className="bo-right">ยอดใช้จ่ายสะสม</th>
                <th className="bo-center">ใช้งานล่าสุด</th>
                <th className="bo-center">ระดับสมาชิก</th>
                <th className="bo-center">การกระทำ</th>
              </tr>
            </thead>
            <tbody>
              {sortedCustomers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="bo-empty">ไม่พบลูกค้าที่ค้นหา</td>
                </tr>
              ) : (
                sortedCustomers.map((customer) => {
                  const tierMeta = customerTierMeta[customer.tier];
                  const customerCode = customer.code ?? "00000000";
                  return (
                    <tr key={customer.id}>
                      <td>
                        <div className="bo-crm-code-cell">
                          <div className="bo-crm-barcode-mini" dangerouslySetInnerHTML={{ __html: generateBarcodeSVG(customerCode, 24, 1) }} />
                          <span className="bo-crm-code-text">{customerCode}</span>
                        </div>
                      </td>
                      <td>
                        <div className="bo-crm-name">{customer.name}</div>
                        <div className="bo-order-sub">{customer.email || "-"}</div>
                      </td>
                      <td>{customer.phone}</td>
                      <td className="bo-right">{formatCurrency(customer.totalSpent)}</td>
                      <td className="bo-center">
                        <div className="bo-order-time">{formatTime(customer.lastVisit)}</div>
                        <div className="bo-order-sub">{formatDate(customer.lastVisit)}</div>
                      </td>
                      <td className="bo-center">
                        <span className={`bo-tier-pill ${tierMeta.tone}`}>{tierMeta.label}</span>
                      </td>
                      <td className="bo-center">
                        <button
                          type="button"
                          className="bo-action-btn"
                          onClick={() => onOpenCustomerProfile(customer)}
                        >
                          ดูโปรไฟล์
                        </button>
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
