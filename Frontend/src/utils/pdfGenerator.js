import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

const formatCurrency = (amount) => {
  const formatted = new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(Math.abs(amount || 0));
  return `${amount < 0 ? '-' : ''}Rs. ${formatted}`;
};

const formatDate = (dateStr) => {
  if (!dateStr) return "-";
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return "-";
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}`;
};

/** Loose Agency Expenses: date-only rows (midnight) hide the bogus "12:00 am". */
export const formatLooseExpenseDate = (dateStr) => {
  if (!dateStr) return "-";
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return "-";
  const dateOpts = { day: "2-digit", month: "2-digit", year: "numeric" };
  if (
    date.getHours() === 0 &&
    date.getMinutes() === 0 &&
    date.getSeconds() === 0
  ) {
    return date.toLocaleDateString("en-IN", dateOpts);
  }
  return date.toLocaleString("en-IN", {
    ...dateOpts,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};


const addHeader = (doc, title) => {
  // Clean Modern Header
  const headerHeight = 35;
  
  // Subtle top accent line
  doc.setFillColor(15, 23, 42); // Slate 900
  doc.rect(0, 0, 210, 2, "F");

  // Logo Image
  try {
    // Increased size and adjusted position for better visibility on white background
    doc.addImage("/logo.png", "PNG", 14, 8, 22, 22);
  } catch (e) {
    doc.setFillColor(15, 23, 42);
    doc.rect(14, 8, 22, 22, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text("AA", 20, 21);
  }
  
  // Company Info
  doc.setTextColor(15, 23, 42); // Slate 900
  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.text("aemje architect", 42, 18);
  
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(100, 116, 139); // Slate 500
  doc.text("Project & Vendor Management System", 42, 24);
  
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(title.toUpperCase(), 42, 32);
  
  // Bottom Divider
  doc.setDrawColor(226, 232, 240); // Slate 200
  doc.line(14, 38, 196, 38);
  
  doc.setTextColor(0, 0, 0);
};

const addFooter = (doc) => {
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(128, 128, 128);
    doc.text(
      `Generated on ${new Date().toLocaleString("en-IN")} | Page ${i} of ${pageCount}`,
      14,
      290
    );
  }
};

// Project Profitability Report
export const generateProjectProfitabilityPDF = (project, analytics, vendorPayments, customerPayments, vendors) => {
  const doc = new jsPDF();
  addHeader(doc, "Project Profitability Report");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(project.name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Client: ${project.client_name}`, 14, y);
  y += 5;
  doc.text(`Type: ${project.project_type} | Status: ${project.status}`, 14, y);
  y += 5;
  doc.text(`Start Date: ${formatDate(project.start_date)}`, 14, y);
  y += 10;

  // Summary Box
  doc.setFillColor(243, 244, 246);
  doc.rect(14, y, 182, 45, "F");
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.text("Financial Summary", 18, y + 7);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const summaryData = [
    ["Contract Amount:", formatCurrency(analytics.contract_amount)],
    ["Total Received:", formatCurrency(analytics.total_received)],
    ["Outstanding Balance:", formatCurrency(analytics.outstanding_balance)],
    ["Total Vendor Payments:", formatCurrency(analytics.total_vendor_paid)],
    ["Total Staff Expenses:", formatCurrency(analytics.total_staff_paid)],
    ["Net Profit:", formatCurrency(analytics.profit)],
  ];
  summaryData.forEach((row, i) => {
    doc.text(row[0], 18, y + 15 + i * 6);
    doc.setFont("helvetica", "bold");
    doc.text(row[1], 120, y + 15 + i * 6);
    doc.setFont("helvetica", "normal");
  });
  y += 55;

  // Customer Payments Table
  if (customerPayments.length > 0) {
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Customer Payments Received", 14, y);
    y += 3;
    autoTable(doc, {
      startY: y + 2,
      head: [["Sr.No", "Date", "Mode", "Receipt No.", "Description", "Amount"]],
      body: customerPayments.map((p, index) => [
        index + 1,
        formatDate(p.payment_date),
        p.payment_mode,
        p.receipt_number || "-",
        p.description || "-",
        formatCurrency(p.amount),
      ]),
      theme: "grid",
      headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
      styles: { fontSize: 9 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // Vendor Payments Table
  if (vendorPayments.length > 0) {
    if (y > 240) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Vendor Payments Made", 14, y);
    autoTable(doc, {
      startY: y + 2,
      head: [["Sr.No", "Date", "Vendor", "Type", "Mode", "Invoice", "Amount"]],
      body: vendorPayments.map((p, index) => {
        const v = vendors.find((v) => v.id === p.vendor_id);
        return [
          index + 1,
          formatDate(p.payment_date),
          v?.name || "-",
          v?.vendor_type || "-",
          p.payment_mode,
          p.invoice_number || "-",
          formatCurrency(p.amount),
        ];
      }),
      theme: "grid",
      headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
      styles: { fontSize: 9 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // Loose Expenses Table
  if (analytics.loose_expenses && analytics.loose_expenses.length > 0) {
    if (y > 240) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Miscellaneous / Loose Expenses", 14, y);
    autoTable(doc, {
      startY: y + 2,
      head: [["Sr.No", "Date", "Vendor / Particulars", "Category", "Mode", "Amount"]],
      body: analytics.loose_expenses.map((e, index) => [
        index + 1,
        formatLooseExpenseDate(e.date),
        e.vendor_name,
        e.category,
        e.payment_mode,
        formatCurrency(e.amount),
      ]),
      theme: "grid",
      headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
      styles: { fontSize: 9 },
    });
  }

  addFooter(doc);
  doc.save(`${project.name.replace(/\s+/g, "_")}_Profitability_Report.pdf`);
};

// Customer Statement
export const generateCustomerStatementPDF = (project, payments, outstanding) => {
  const doc = new jsPDF();
  addHeader(doc, "Customer Statement");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(project.client_name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Project: ${project.name}`, 14, y);
  y += 5;
  doc.text(`Contract Amount: ${formatCurrency(project.contract_amount)}`, 14, y);
  y += 10;

  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Receipt No.", "Mode", "Description", "Amount"]],
    body: payments.map((p, index) => [
      index + 1,
      formatDate(p.payment_date),
      p.receipt_number || "-",
      p.payment_mode,
      p.description || "-",
      formatCurrency(p.amount),
    ]),
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    foot: [["", "", "", "Total Received:", formatCurrency(totalPaid)]],
    footStyles: { fillColor: [229, 231, 235], textColor: [0, 0, 0], fontStyle: "bold" },
  });

  y = doc.lastAutoTable.finalY + 10;
  doc.setFillColor(254, 243, 199);
  doc.rect(14, y, 182, 20, "F");
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text("Outstanding Balance:", 18, y + 12);
  doc.setTextColor(220, 38, 38);
  doc.text(formatCurrency(outstanding), 120, y + 12);

  addFooter(doc);
  doc.save(`${project.client_name.replace(/\s+/g, "_")}_Statement.pdf`);
};

// Customer Payment Receipt
export const generateCustomerReceiptPDF = (payment, project) => {
  const doc = new jsPDF();
  addHeader(doc, "Payment Receipt");

  let y = 45;
  doc.setFillColor(240, 253, 244);
  doc.rect(14, y, 182, 75, "F");

  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(22, 163, 74);
  doc.text("PAYMENT RECEIVED", 100, y + 12, { align: "center" });

  doc.setTextColor(0, 0, 0);
  doc.setFontSize(24);
  doc.text(formatCurrency(payment.amount), 100, y + 25, { align: "center" });

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  const details = [
    ["Receipt No.:", payment.receipt_number || "-"],
    ["Date:", formatDate(payment.payment_date)],
    ["Received From:", project.client_name],
    ["Project:", project.name],
    ["Payment Mode:", payment.payment_mode],
    ["Description:", payment.description || "-"],
  ];
  details.forEach((row, i) => {
    doc.setFont("helvetica", "bold");
    doc.text(row[0], 20, y + 38 + i * 6);
    doc.setFont("helvetica", "normal");
    doc.text(row[1], 70, y + 38 + i * 6);
  });

  y += 85;
  doc.setFontSize(10);
  doc.text("Thank you for your payment!", 100, y, { align: "center" });
  y += 20;
  doc.text("_______________________", 130, y);
  doc.text("Authorized Signature", 138, y + 5);

  addFooter(doc);
  doc.save(`Receipt_${payment.receipt_number || payment.id.slice(0, 8)}.pdf`);
};

// Vendor Payment Voucher
export const generateVendorVoucherPDF = (payment, vendor, project) => {
  const doc = new jsPDF();
  addHeader(doc, "Vendor Payment Voucher");

  let y = 45;
  doc.setFillColor(254, 242, 242);
  doc.rect(14, y, 182, 85, "F");

  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(220, 38, 38);
  doc.text("PAYMENT VOUCHER", 100, y + 12, { align: "center" });

  doc.setTextColor(0, 0, 0);
  doc.setFontSize(24);
  doc.text(formatCurrency(payment.amount), 100, y + 25, { align: "center" });

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  const details = [
    ["Voucher Date:", formatDate(payment.payment_date)],
    ["Invoice No.:", payment.invoice_number || "-"],
    ["Paid To:", vendor.name],
    ["Vendor Type:", vendor.vendor_type],
    ["Contact:", vendor.contact_number || "-"],
    ["Project:", project.name],
    ["Payment Mode:", payment.payment_mode],
    ["Description:", payment.description || "-"],
  ];
  details.forEach((row, i) => {
    doc.setFont("helvetica", "bold");
    doc.text(row[0], 20, y + 38 + i * 6);
    doc.setFont("helvetica", "normal");
    doc.text(row[1], 70, y + 38 + i * 6);
  });

  y += 95;
  doc.text("_______________________", 30, y);
  doc.text("Received By", 42, y + 5);
  doc.text("_______________________", 130, y);
  doc.text("Authorized Signature", 138, y + 5);

  addFooter(doc);
  doc.save(`Voucher_${payment.invoice_number || payment.id.slice(0, 8)}.pdf`);
};

// All Projects Summary
export const generateAllProjectsReportPDF = (projects, vendorPayments, customerPayments) => {
  const doc = new jsPDF();
  addHeader(doc, "All Projects Summary Report");

  let y = 50;
  const rows = projects.map((p) => {
    const received = customerPayments.filter((cp) => cp.project_id === p.id).reduce((s, cp) => s + cp.amount, 0);
    const vendorPaid = vendorPayments.filter((vp) => vp.project_id === p.id).reduce((s, vp) => s + vp.amount, 0);
    const outstanding = (p.contract_amount || 0) - received;
    const profit = received - vendorPaid;
    return [
      p.name,
      p.client_name,
      p.project_type === "Turnkey Project" ? "Turnkey" : "Consultation",
      formatCurrency(p.contract_amount || 0),
      formatCurrency(received),
      formatCurrency(outstanding),
      formatCurrency(vendorPaid),
      formatCurrency(profit),
    ];
  });

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Project", "Client", "Type", "Contract", "Received", "Outstanding", "Vendor Paid", "Profit"]],
    body: rows.map((r, i) => [i + 1, ...r]),
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 8 },
  });

  addFooter(doc);
  doc.save("All_Projects_Summary.pdf");
};

// General Expenses Report
export const generateGeneralExpensesPDF = (expenses, totalAmount, filters = {}) => {
  const doc = new jsPDF();
  addHeader(doc, "Office Expenses Report");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("Business Operating Expenses", 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Period: ${filters.startDate || 'All'} to ${filters.endDate || 'All'}`, 14, y);
  y += 5;
  doc.text(`Total Amount: ${formatCurrency(totalAmount)}`, 14, y);
  y += 10;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Title", "Category", "Mode", "Amount"]],
    body: expenses.map((e, index) => [
      index + 1,
      formatDate(e.date),
      e.title,
      e.category,
      e.payment_mode,
      formatCurrency(e.amount),
    ]),
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 8 },
    columnStyles: {
      4: { halign: "right", fontStyle: "bold", textColor: [220, 38, 38] },
    },
  });

  addFooter(doc);
  doc.save("Office_Expenses_Report.pdf");
};

// Loose Agency Expenses Report
export const generateLooseExpensesReportPDF = (expenses, totalAmount, filters, projectName = "All Projects") => {
  const doc = new jsPDF();
  addHeader(doc, "Loose Agency Expenses Report");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(projectName, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Period: ${filters.startDate || 'All'} to ${filters.endDate || 'All'}`, 14, y);
  y += 5;
  doc.text(`Total Amount: ${formatCurrency(totalAmount)}`, 14, y);
  y += 10;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Vendor / Particulars", "Category", "Mode", "Project", "Amount"]],
    body: expenses.map((e, index) => [
      index + 1,
      formatLooseExpenseDate(e.date),
      e.vendor_name,
      e.category,
      e.payment_mode,
      e.project_name || "-",
      formatCurrency(e.amount),
    ]),
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 8 },
    columnStyles: {
      5: { halign: "right", fontStyle: "bold", textColor: [220, 38, 38] },
    },
  });

  addFooter(doc);
  doc.save("Loose_Expenses_Report.pdf");
};

// Client Payments Received Report
export const generateClientPaymentsReportPDF = (payments, totalAmount, filters, clientName = "All Clients") => {
  const doc = new jsPDF();
  addHeader(doc, "Client Payments Received Report");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(clientName, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Period: ${filters.startDate || 'All'} to ${filters.endDate || 'All'}`, 14, y);
  y += 5;
  doc.text(`Total Received: ${formatCurrency(totalAmount)}`, 14, y);
  y += 10;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Client / Project", "Receipt No.", "Mode", "Amount"]],
    body: payments.map((p, index) => [
      index + 1,
      formatDate(p.payment_date),
      `${p.client_name || '-'}\n${p.project_name || '-'}`,
      p.receipt_number || "-",
      p.payment_mode,
      formatCurrency(p.amount),
    ]),
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 8 },
    columnStyles: {
      4: { halign: "right", fontStyle: "bold", textColor: [22, 163, 74] },
    },
  });

  addFooter(doc);
  doc.save("Client_Payments_Report.pdf");
};

// Agency Project Ledger (Contract Summary) Report
export const generateAgencyLedgerPDF = (ledgerSummary, filters) => {
  const doc = new jsPDF();
  addHeader(doc, "Agency Project Ledger Summary");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("Agency Work Contracts vs Payments", 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Filters: Project: ${filters.project_name || 'All'} | Agency: ${filters.vendor_name || 'All'}`, 14, y);
  y += 10;

  const totalContract = ledgerSummary.reduce((sum, item) => sum + (item.contract_amount || 0), 0);
  const totalPaid = ledgerSummary.reduce((sum, item) => sum + (item.total_paid || 0), 0);
  const totalBalance = totalContract - totalPaid;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Agency / Vendor", "Project", "Contract Amount", "Total Paid", "Remaining Balance", "Progress"]],
    body: ledgerSummary.map((item, index) => {
      const progress = Math.min(100, (item.total_paid / item.contract_amount) * 100) || 0;
      return [
        index + 1,
        item.vendor_name,
        item.project_name,
        formatCurrency(item.contract_amount),
        formatCurrency(item.total_paid),
        formatCurrency(item.balance),
        `${progress.toFixed(0)}%`
      ];
    }),
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 9 },
    foot: [["Total", "", formatCurrency(totalContract), formatCurrency(totalPaid), formatCurrency(totalBalance), ""]],
    footStyles: { fillColor: [229, 231, 235], textColor: [0, 0, 0], fontStyle: "bold" },
  });

  addFooter(doc);
  doc.save("Agency_Project_Ledger_Summary.pdf");
};

// Agency Payments Entry Report
export const generateAgencyPaymentsReportPDF = (payments, totalAmount, filters, vendorName = "All Agencies") => {
  const doc = new jsPDF();
  addHeader(doc, "Agency Payments Report");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(vendorName, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Period: ${filters.startDate || 'All'} to ${filters.endDate || 'All'}`, 14, y);
  y += 5;
  doc.text(`Total Paid: ${formatCurrency(totalAmount)}`, 14, y);
  y += 10;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Agency / Project", "Invoice No.", "Mode", "Amount"]],
    body: payments.map((p, index) => [
      index + 1,
      formatDate(p.payment_date),
      `${p.vendor_name || '-'}\n${p.project_name || '-'}`,
      p.invoice_number || "-",
      p.payment_mode,
      formatCurrency(p.amount),
    ]),
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 8 },
    columnStyles: {
      4: { halign: "right", fontStyle: "bold", textColor: [220, 38, 38] },
    },
  });

  addFooter(doc);
  doc.save("Agency_Payments_Report.pdf");
};

// Staff Salary Receipt
export const generateStaffSalaryReceiptPDF = (transaction, staff) => {
  const doc = new jsPDF();
  addHeader(doc, "Salary Payment Receipt");

  let y = 45;
  doc.setFillColor(239, 246, 255); // Light blue for salary
  doc.rect(14, y, 182, 85, "F");

  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(51, 65, 85);
  doc.text("SALARY PAYMENT RECEIPT", 100, y + 12, { align: "center" });

  doc.setTextColor(0, 0, 0);
  doc.setFontSize(24);
  doc.text(formatCurrency(transaction.amount), 100, y + 25, { align: "center" });

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  const details = [
    ["Payment Date:", formatDate(transaction.transaction_date)],
    ["Reference No.:", transaction.reference_number || "-"],
    ["Employee Name:", staff.name],
    ["Designation:", staff.designation || "-"],
    ["Staff Type:", staff.staff_type],
    ["Paid By:", transaction.paid_by || "-"],
    ["Monthly Salary:", formatCurrency(staff.monthly_salary)],
    ["Description:", transaction.description || "-"],
  ];
  details.forEach((row, i) => {
    doc.setFont("helvetica", "bold");
    doc.text(row[0], 20, y + 38 + i * 6);
    doc.setFont("helvetica", "normal");
    doc.text(row[1], 70, y + 38 + i * 6);
  });

  y += 95;
  doc.text("_______________________", 30, y);
  doc.text("Employee Signature", 42, y + 5);
  doc.text("_______________________", 130, y);
  doc.text("Authorized Signature", 138, y + 5);

  addFooter(doc);
  doc.save(`Salary_Receipt_${staff.name.replace(/\s+/g, "_")}_${transaction.id.slice(0, 8)}.pdf`);
};

// Project Detailed Ledger Report
export const generateProjectLedgerPDF = (project, ledgerData, filteredLedger) => {
  const doc = new jsPDF();
  addHeader(doc, "Project Detailed Ledger");

  const originalContract =
    ledgerData.project?.original_contract_amount ??
    ledgerData.summary?.original_contract_amount ??
    project.original_contract_amount ??
    project.contract_amount ??
    0;
  const revisedContract = ledgerData.project?.contract_amount ?? project.contract_amount ?? 0;
  const scopeAdjustment = ledgerData.project?.scope_adjustment ?? ledgerData.summary?.scope_adjustment ?? 0;

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(project.name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Client: ${project.client_name}`, 14, y);
  y += 5;
  doc.text(`Original Contract Value: ${formatCurrency(originalContract)}`, 14, y);
  y += 5;
  doc.text(
    `Revised Contract Value: ${formatCurrency(revisedContract)}${scopeAdjustment ? ` (Scopes ${scopeAdjustment > 0 ? "+" : "−"}${formatCurrency(Math.abs(scopeAdjustment))})` : ""}`,
    14,
    y
  );
  y += 5;
  doc.text(`Date Range: ${formatDate(new Date())}`, 14, y);
  y += 10;

  // Summary Grid
  const summaryX = 14;
  const colWidth = 30.5;
  
  // Original Contract
  doc.setFillColor(241, 245, 249);
  doc.rect(summaryX, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text("Original Contract", summaryX + 2, y + 7);
  doc.setFontSize(8);
  doc.text(formatCurrency(originalContract), summaryX + 2, y + 15);

  // Revised Contract
  doc.setFillColor(238, 242, 255);
  doc.rect(summaryX + colWidth, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(67, 56, 202);
  doc.text("Revised Contract", summaryX + colWidth + 2, y + 7);
  doc.setFontSize(8);
  doc.text(formatCurrency(revisedContract), summaryX + colWidth + 2, y + 15);

  // Received
  doc.setFillColor(240, 253, 244);
  doc.rect(summaryX + colWidth * 2, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(22, 163, 74);
  doc.text("Total Received", summaryX + colWidth * 2 + 2, y + 7);
  doc.setFontSize(8);
  doc.text(formatCurrency(ledgerData.summary.total_received), summaryX + colWidth * 2 + 2, y + 15);

  // Spent
  doc.setFillColor(254, 242, 242);
  doc.rect(summaryX + colWidth * 3, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(220, 38, 38);
  doc.text("Total Spent", summaryX + colWidth * 3 + 2, y + 7);
  doc.setFontSize(8);
  doc.text(formatCurrency(ledgerData.summary.total_spent), summaryX + colWidth * 3 + 2, y + 15);

  // Discount Given
  doc.setFillColor(255, 251, 235);
  doc.rect(summaryX + colWidth * 4, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(180, 83, 9);
  doc.text("Discount Given", summaryX + colWidth * 4 + 2, y + 7);
  doc.setFontSize(8);
  doc.text(formatCurrency(ledgerData.summary.total_discount || 0), summaryX + colWidth * 4 + 2, y + 15);

  // Net Profit
  doc.setFillColor(239, 246, 255);
  doc.rect(summaryX + colWidth * 5, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(30, 64, 175);
  doc.text("Net Profit", summaryX + colWidth * 5 + 2, y + 7);
  doc.setFontSize(8);
  doc.text(formatCurrency(ledgerData.summary.net_balance), summaryX + colWidth * 5 + 2, y + 15);

  y += 30;
  doc.setTextColor(0, 0, 0);

  const agencyRows = ledgerData.vendor_summary || [];
  if (agencyRows.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("Agency Ledger (Project-wise)", 14, y);
    y += 4;

    autoTable(doc, {
      startY: y,
      head: [["Name", "Type", "Contract Amt", "Paid Till Date", "Remaining", "Status"]],
      body: agencyRows.map((v) => {
        const isScope = v.source_type === "scope" || String(v.vendor_id || "").startsWith("scope:");
        const remaining = v.remaining ?? ((v.contract_amount || 0) - (v.total_paid || 0));
        const status = remaining <= 0 && (v.contract_amount || 0) > 0 ? "PAID" : "PENDING";
        return [
          v.vendor_name,
          isScope ? "Scope" : "Vendor",
          formatCurrency(v.contract_amount || 0),
          formatCurrency(v.total_paid || 0),
          formatCurrency(remaining),
          status,
        ];
      }),
      theme: "striped",
      headStyles: { fillColor: [15, 23, 42], fontSize: 9, fontStyle: "bold" },
      styles: { fontSize: 8, cellPadding: 2.5 },
      columnStyles: {
        2: { halign: "right" },
        3: { halign: "right", textColor: [22, 163, 74] },
        4: { halign: "right" },
        5: { halign: "center" },
      },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(0, 0, 0);
  doc.text("Project Transactions Ledger", 14, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Particulars", "Category", "Inflow (+)", "Outflow (-)", "Balance"]],
    body: filteredLedger.map((item, index) => [
      index + 1,
      item.source_type === "loose_expense"
        ? formatLooseExpenseDate(item.date)
        : formatDate(item.date),
      item.particulars,
      item.category,
      item.type === "Inflow" ? formatCurrency(item.amount) : "-",
      item.type === "Outflow" ? formatCurrency(item.amount) : "-",
      formatCurrency(item.balance),
    ]),
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 8, cellPadding: 3 },
    columnStyles: {
      4: { halign: "right", textColor: [22, 163, 74] },
      5: { halign: "right", textColor: [220, 38, 38] },
      6: { halign: "right", fontStyle: "bold" },
    },
  });

  addFooter(doc);
  doc.save(`Ledger_${project.name.replace(/\s+/g, "_")}.pdf`);
};

// Staff Account Ledger Report
export const generateStaffLedgerPDF = (staff, ledgerData, filteredTransactions) => {
  const doc = new jsPDF();
  addHeader(doc, "Staff Account Ledger");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(staff.name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Staff Type: ${staff.staff_type}`, 14, y);
  y += 5;
  doc.text(`Current Balance: ${formatCurrency(ledgerData.current_balance)}`, 14, y);
  doc.setFontSize(8);
  doc.setTextColor(100);
  doc.text(ledgerData.current_balance > 0 ? "(Staff owes company)" : "(Company owes staff)", 14, y + 4);
  doc.setTextColor(0);
  y += 12;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Description / Project", "Paid On Account", "Spent (Exp)", "Balance"]],
    body: filteredTransactions.map((tx, index) => [
      index + 1,
      formatDate(tx.transaction_date),
      `${tx.transaction_type}${tx.project_name ? ` - ${tx.project_name}` : ''}`,
      tx.received > 0 ? formatCurrency(tx.received) : "-",
      tx.spent > 0 ? formatCurrency(tx.spent) : "-",
      formatCurrency(tx.balance),
    ]),
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 8, cellPadding: 3 },
    columnStyles: {
      2: { halign: "right", textColor: [249, 115, 22] }, // Orange for received
      3: { halign: "right", textColor: [22, 163, 74] }, // Green for spent
      4: { halign: "right", fontStyle: "bold" },
    },
  });

  addFooter(doc);
  doc.save(`Staff_Ledger_${staff.name.replace(/\s+/g, "_")}.pdf`);
};

// Loan Account Ledger Report
export const generateLoanLedgerPDF = (loan, details, timeline) => {
  const doc = new jsPDF();
  addHeader(doc, "Personal Loan Account Ledger");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(loan.person_name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Purpose: ${loan.purpose || '-'} | Status: ${loan.status} | Given Date: ${formatDate(loan.given_date)}`, 14, y);
  y += 10;

  // Summary Grid
  const summaryX = 14;
  const colWidth = 60;
  
  // Total Given (Paid)
  doc.setFillColor(255, 247, 237); // Orange-50
  doc.rect(summaryX, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setTextColor(194, 65, 12); // Orange-700
  doc.text("Total Given (Paid)", summaryX + 5, y + 7);
  doc.text(formatCurrency(details.total_given), summaryX + 5, y + 15);

  // Total Received (Returned)
  doc.setFillColor(240, 253, 244); // Green-50
  doc.rect(summaryX + colWidth, y, colWidth - 2, 20, "F");
  doc.setTextColor(21, 128, 61); // Green-700
  doc.text("Total Received (Returned)", summaryX + colWidth + 5, y + 7);
  doc.text(formatCurrency(details.total_repaid), summaryX + colWidth + 5, y + 15);

  // Yet to Receive (Balance Due)
  doc.setFillColor(254, 242, 242); // Red-50
  doc.rect(summaryX + colWidth * 2, y, colWidth - 2, 20, "F");
  doc.setTextColor(185, 28, 28); // Red-700
  doc.text("Yet to Receive (Due)", summaryX + colWidth * 2 + 5, y + 7);
  doc.text(formatCurrency(details.outstanding), summaryX + colWidth * 2 + 5, y + 15);

  y += 30;
  doc.setTextColor(0, 0, 0);

  // Calculate running balance for the table
  let runningBalance = 0;
  const tableBody = timeline.map((event, index) => {
    const isOutflow = event.type === 'GIVEN';
    if (isOutflow) {
      runningBalance += event.amount;
    } else {
      runningBalance -= event.amount;
    }

    const particularsText = event.notes
      ? `${event.title} - ${event.notes}`
      : (isOutflow && loan.purpose ? `${event.title} - ${loan.purpose}` : event.title);
    
    return [
      index + 1,
      formatDate(event.date),
      particularsText,
      event.mode,
      isOutflow ? formatCurrency(event.amount) : "-",
      !isOutflow ? formatCurrency(event.amount) : "-",
      formatCurrency(runningBalance)
    ];
  });

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Particulars / Purpose", "Mode", "Paid (Given)", "Received (Returned)", "Yet to Receive"]],
    body: tableBody,
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 9, fontStyle: "bold" },
    styles: { fontSize: 8, cellPadding: 3 },
    columnStyles: {
      4: { halign: "right", textColor: [194, 65, 12] },
      5: { halign: "right", textColor: [21, 128, 61] },
      6: { halign: "right", fontStyle: "bold", textColor: [185, 28, 28] },
    },
    foot: [[
      "Total Summary", "", "", "",
      formatCurrency(details.total_given),
      formatCurrency(details.total_repaid),
      formatCurrency(details.outstanding)
    ]],
    footStyles: { fillColor: [229, 231, 235], textColor: [0, 0, 0], fontStyle: "bold" },
  });

  addFooter(doc);
  doc.save(`Loan_Ledger_${loan.person_name.replace(/\s+/g, "_")}.pdf`);
};

// Loans & Help List Summary Report
export const generatePersonalLoansListPDF = (loans, analytics, filters = {}) => {
  const doc = new jsPDF();
  addHeader(doc, "Loans & Help Summary Report");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("Personal Loans & Financial Help", 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Period: ${filters.startDate || 'All'} to ${filters.endDate || 'All'} | Status: ${filters.status || 'All'}`, 14, y);
  y += 10;

  // Summary Grid
  const summaryX = 14;
  const colWidth = 60;

  // Total Given (Paid)
  doc.setFillColor(255, 247, 237); // Orange-50
  doc.rect(summaryX, y, colWidth - 2, 20, "F");
  doc.setFont("helvetica", "bold");
  doc.setTextColor(194, 65, 12); // Orange-700
  doc.text("Total Given (Paid)", summaryX + 5, y + 7);
  doc.text(formatCurrency(analytics.totalGiven), summaryX + 5, y + 15);

  // Total Received (Returned)
  doc.setFillColor(240, 253, 244); // Green-50
  doc.rect(summaryX + colWidth, y, colWidth - 2, 20, "F");
  doc.setTextColor(21, 128, 61); // Green-700
  doc.text("Total Received (Returned)", summaryX + colWidth + 5, y + 7);
  doc.text(formatCurrency(analytics.totalReturned), summaryX + colWidth + 5, y + 15);

  // Yet to Receive (Balance Due)
  doc.setFillColor(254, 242, 242); // Red-50
  doc.rect(summaryX + colWidth * 2, y, colWidth - 2, 20, "F");
  doc.setTextColor(185, 28, 28); // Red-700
  doc.text("Yet to Receive (Due)", summaryX + colWidth * 2 + 5, y + 7);
  doc.text(formatCurrency(analytics.balanceDue), summaryX + colWidth * 2 + 5, y + 15);

  y += 30;
  doc.setTextColor(0, 0, 0);

  const tableBody = loans.map((loan, index) => {
    const totalGiven = loan.total_given || loan.amount || 0;
    const totalRepaid = loan.total_repaid || 0;
    const yetToReceive = loan.outstanding ?? Math.max(0, totalGiven - totalRepaid);

    let statusLabel = "PENDING";
    if (yetToReceive <= 0 || loan.status === "RETURNED") {
      statusLabel = "RETURNED";
    } else if (totalRepaid > 0) {
      statusLabel = "PARTIAL";
    }

    return [
      index + 1,
      formatDate(loan.given_date),
      loan.person_name,
      loan.purpose || "-",
      loan.payment_mode || "-",
      formatCurrency(totalGiven),
      formatCurrency(totalRepaid),
      formatCurrency(yetToReceive),
      statusLabel,
    ];
  });

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Person", "Purpose", "Mode", "Paid (Given)", "Received (Returned)", "Yet to Receive", "Status"]],
    body: tableBody,
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], fontSize: 9, fontStyle: "bold" },
    styles: { fontSize: 8, cellPadding: 3 },
    columnStyles: {
      5: { halign: "right", textColor: [194, 65, 12] },
      6: { halign: "right", textColor: [21, 128, 61] },
      7: { halign: "right", fontStyle: "bold", textColor: [185, 28, 28] },
      8: { halign: "center" },
    },
    foot: [[
      "Total Filtered Summary", "", "", "", "",
      formatCurrency(analytics.totalGiven),
      formatCurrency(analytics.totalReturned),
      formatCurrency(analytics.balanceDue),
      ""
    ]],
    footStyles: { fillColor: [229, 231, 235], textColor: [0, 0, 0], fontStyle: "bold" },
  });

  addFooter(doc);
  doc.save("Loans_and_Help_Report.pdf");
};

// Inquiry Details PDF
export const generateInquiryPDF = (inquiry) => {
  const doc = new jsPDF();
  addHeader(doc, "Project Inquiry Details");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("CUSTOMER DETAILS", 14, y);
  y += 7;
  
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  const custDetails = [
    ["Customer Name:", inquiry.customer?.name || "Unknown"],
    ["Contact:", inquiry.customer?.contact_number || "-"],
    ["Email:", inquiry.customer?.email || "-"],
    ["Address:", inquiry.customer?.address || "-"],
  ];
  custDetails.forEach((row, i) => {
    doc.setFont("helvetica", "bold");
    doc.text(row[0], 14, y + i * 6);
    doc.setFont("helvetica", "normal");
    doc.text(row[1], 50, y + i * 6);
  });
  
  y += 30;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("INQUIRY INFORMATION", 14, y);
  y += 7;
  
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  const inqDetails = [
    ["Inquiry Date:", formatDate(inquiry.inquiry_date)],
    ["Service Requested:", inquiry.service_requested || "-"],
    ["Project Type:", inquiry.project_type],
    ["Status:", inquiry.status],
    ["Approx Budget:", formatCurrency(inquiry.approx_budget)],
    ["Source:", inquiry.source],
    ["Reference By:", inquiry.reference_by || "-"],
  ];
  inqDetails.forEach((row, i) => {
    doc.setFont("helvetica", "bold");
    doc.text(row[0], 14, y + i * 6);
    doc.setFont("helvetica", "normal");
    doc.text(row[1], 50, y + i * 6);
  });

  if (inquiry.description) {
    y += 50;
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Notes / Description", 14, y);
    y += 6;
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    const splitDesc = doc.splitTextToSize(inquiry.description, 180);
    doc.text(splitDesc, 14, y);
  }

  addFooter(doc);
  doc.save(`Inquiry_${(inquiry.customer?.name || 'Unknown').replace(/\s+/g, "_")}_${new Date(inquiry.inquiry_date).getTime()}.pdf`);
};

// Detailed Staff Salary Ledger
export const generateDetailedStaffSalaryPDF = (staff, transactions, period) => {
  const doc = new jsPDF();
  addHeader(doc, "Detailed Salary Ledger");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(staff.name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Designation: ${staff.designation || "-"} | Monthly Salary: ${formatCurrency(staff.monthly_salary)}`, 14, y);
  y += 5;
  doc.text(`Period: ${period}`, 14, y);
  y += 10;

  const totalPaid = transactions.reduce((sum, tx) => sum + tx.amount, 0);

  // Summary Card
  doc.setFillColor(248, 250, 252);
  doc.rect(14, y, 182, 15, "F");
  doc.setFont("helvetica", "bold");
  doc.text("Total Salary Paid in Period:", 20, y + 9);
  doc.setTextColor(22, 163, 74);
  doc.text(formatCurrency(totalPaid), 120, y + 9);
  doc.setTextColor(0, 0, 0);
  y += 22;

  autoTable(doc, {
    startY: y,
    head: [["Date", "Project", "Description", "Amount"]],
    body: transactions.map((tx) => [
      formatDate(tx.transaction_date),
      tx.project_name || "-",
      tx.description || "-",
      formatCurrency(tx.amount),
    ]),
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 9, cellPadding: 3 },
    columnStyles: {
      3: { halign: "right", fontStyle: "bold" },
    },
  });

  addFooter(doc);
  doc.save(`Salary_Ledger_${staff.name.replace(/\s+/g, "_")}_${period.replace(/\s+/g, "_")}.pdf`);
};

// Consolidated Salary Ledger
export const generateConsolidatedSalaryPDF = (salaryData, period) => {
  const doc = new jsPDF();
  addHeader(doc, "Consolidated Salary Ledger");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(`Period: ${period}`, 14, y);
  y += 10;

  const totalAmount = salaryData.reduce((sum, item) => sum + item.amount, 0);

  autoTable(doc, {
    startY: y,
    head: [["Staff Name", "Designation", "Monthly Salary", "Total Payout"]],
    body: salaryData.map((s) => [
      s.name,
      s.designation || "-",
      formatCurrency(s.monthly_salary),
      formatCurrency(s.amount),
    ]),
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    foot: [["Total", "", "", formatCurrency(totalAmount)]],
    footStyles: { fillColor: [229, 231, 235], textColor: [0, 0, 0], fontStyle: "bold" },
  });

  addFooter(doc);
  doc.save(`Consolidated_Salary_${period.replace(/\s+/g, "_")}.pdf`);
};

// Additional Work Statement PDF
export const generateAdditionalWorkPDF = (project, additionalWorks) => {
  const doc = new jsPDF();
  addHeader(doc, "Scope Variations Statement");

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(project.name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Client: ${project.client_name}`, 14, y);
  y += 5;
  doc.text(`Date: ${formatDate(new Date())}`, 14, y);
  y += 10;

  // Table of Additional Work
  const totalAdditional = additionalWorks.reduce((sum, item) => sum + (item.amount || 0), 0);
  const originalContract = project.original_contract_amount !== undefined ? project.original_contract_amount : (project.contract_amount || 0);
  const totalProjectValue = originalContract + totalAdditional;

  autoTable(doc, {
    startY: y,
    head: [["Sr.No", "Date", "Type", "Scope Variation Title", "Description", "Amount"]],
    body: additionalWorks.map((item, index) => [
      index + 1,
      formatDate(item.date),
      item.amount < 0 ? "Deduction" : "Addition",
      item.title,
      item.description || "-",
      formatCurrency(item.amount),
    ]),
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], fontSize: 10, fontStyle: "bold" },
    styles: { fontSize: 9 },
    didParseCell: (data) => {
      if (data.section === "body") {
        const type = data.row.raw[2];
        if (type === "Addition") {
          if (data.column.index === 2 || data.column.index === 5) {
            data.cell.styles.textColor = [21, 128, 61]; // Dark Green (Green-700)
            data.cell.styles.fontStyle = "bold";
          }
        } else if (type === "Deduction") {
          if (data.column.index === 2 || data.column.index === 5) {
            data.cell.styles.textColor = [185, 28, 28]; // Dark Red (Red-700)
            data.cell.styles.fontStyle = "bold";
          }
        }
      }
    }
  });

  y = doc.lastAutoTable.finalY + 15;
  
  if (y > 230) {
    doc.addPage();
    y = 50;
  }

  // Summary box
  doc.setFillColor(243, 244, 246);
  doc.rect(14, y, 182, 38, "F");
  
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("Project Cost Summary", 18, y + 7);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Agreed Original Contract Amount:", 18, y + 16);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(originalContract), 140, y + 16);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text("Net Scope Variations (Additions/Deductions):", 18, y + 23);
  doc.setFont("helvetica", "bold");
  if (totalAdditional > 0) {
    doc.setTextColor(21, 128, 61); // Green-700
  } else if (totalAdditional < 0) {
    doc.setTextColor(185, 28, 28); // Red-700
  } else {
    doc.setTextColor(15, 23, 42);
  }
  doc.text(formatCurrency(totalAdditional), 140, y + 23);

  // Line separator
  doc.setDrawColor(200, 200, 200);
  doc.line(18, y + 27, 192, y + 27);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("Revised Total Project Value:", 18, y + 33);
  doc.text(formatCurrency(totalProjectValue), 140, y + 33);

  addFooter(doc);
  doc.save(`${project.name.replace(/\s+/g, "_")}_Scope_Variations_Statement.pdf`);
};

// Detailed Scope & Payment Statement PDF
export const generateScopeAndPaymentDetailsPDF = (project, additionalWorks, customerPayments) => {
  const doc = new jsPDF();
  addHeader(doc, "Scope & Payment Details Statement");

  const originalContract = project.original_contract_amount !== undefined ? project.original_contract_amount : (project.contract_amount || 0);
  const scopeAdjustment = project.scope_adjustment ?? 0;
  const additions = additionalWorks.filter((item) => (item.amount || 0) >= 0);
  const deductions = additionalWorks.filter((item) => (item.amount || 0) < 0);

  const totalAdditions = additions.reduce((sum, item) => sum + item.amount, 0);
  const totalDeductions = deductions.reduce((sum, item) => sum + Math.abs(item.amount), 0);
  const revisedTotalProjectValue = originalContract + totalAdditions - totalDeductions + scopeAdjustment;

  const totalReceived = customerPayments.reduce((sum, p) => sum + p.amount, 0);
  const outstandingBalance = revisedTotalProjectValue - totalReceived;

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(project.name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Client: ${project.client_name} | Original Contract: ${formatCurrency(originalContract)}`, 14, y);
  y += 5;
  doc.text(`Date: ${formatDate(new Date())}`, 14, y);
  y += 10;

  const sortedPayments = [...customerPayments].sort((a, b) => new Date(a.payment_date) - new Date(b.payment_date));
  const sortedAdditions = [...additions].sort((a, b) => new Date(a.date) - new Date(b.date));
  const sortedDeductions = [...deductions].sort((a, b) => new Date(a.date) - new Date(b.date));

  // 1. Customer Payments Table
  if (y > 230) {
    doc.addPage();
    y = 45;
  }
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("Customer Payments Received", 14, y);
  y += 2;
  
  if (sortedPayments.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [["Sr.No", "Date", "Receipt No.", "Mode", "Description", "Amount"]],
      body: sortedPayments.map((p, index) => [
        index + 1,
        formatDate(p.payment_date),
        p.receipt_number || "-",
        p.payment_mode,
        p.description || "-",
        formatCurrency(p.amount),
      ]),
      theme: "grid",
      headStyles: { fillColor: [15, 23, 42], fontSize: 9, fontStyle: "bold" },
      styles: { fontSize: 8 },
      foot: [["", "", "", "Total Received:", formatCurrency(totalReceived)]],
      footStyles: { fillColor: [243, 244, 246], textColor: [0, 0, 0], fontStyle: "bold", fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    y += 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No payments received yet.", 14, y);
    y += 10;
  }

  // 2. Extra Work Table (Green Section)
  if (y > 230) {
    doc.addPage();
    y = 45;
  }
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(21, 128, 61); // Green-700
  doc.text("Extra Work (+)", 14, y);
  y += 2;

  if (sortedAdditions.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [["Sr.No", "Date", "Variation Title", "Description", "Amount"]],
      body: sortedAdditions.map((item, index) => [
        index + 1,
        formatDate(item.date),
        item.title,
        item.description || "-",
        formatCurrency(item.amount),
      ]),
      theme: "grid",
      headStyles: { fillColor: [220, 252, 231], textColor: [21, 128, 61], fontSize: 9, fontStyle: "bold" }, // Light green header
      styles: { fontSize: 8 },
      columnStyles: {
        4: { textColor: [21, 128, 61], fontStyle: "bold" } // Green amount column
      },
      foot: [["", "", "", "Total Extra Work:", formatCurrency(totalAdditions)]],
      footStyles: { fillColor: [240, 253, 244], textColor: [21, 128, 61], fontStyle: "bold", fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    y += 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No extra work registered.", 14, y);
    y += 10;
  }

  // 3. Reduced Work Table (Red Section)
  if (y > 230) {
    doc.addPage();
    y = 45;
  }
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(185, 28, 28); // Red-700
  doc.text("Reduced Work (-)", 14, y);
  y += 2;

  if (sortedDeductions.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [["Sr.No", "Date", "Variation Title", "Description", "Amount"]],
      body: sortedDeductions.map((item, index) => [
        index + 1,
        formatDate(item.date),
        item.title,
        item.description || "-",
        formatCurrency(Math.abs(item.amount)),
      ]),
      theme: "grid",
      headStyles: { fillColor: [254, 226, 226], textColor: [185, 28, 28], fontSize: 9, fontStyle: "bold" }, // Light red header
      styles: { fontSize: 8 },
      columnStyles: {
        4: { textColor: [185, 28, 28], fontStyle: "bold" } // Red amount column
      },
      foot: [["", "", "", "Total Reduced Work:", formatCurrency(totalDeductions)]],
      footStyles: { fillColor: [254, 242, 242], textColor: [185, 28, 28], fontStyle: "bold", fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    y += 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No reduced work registered.", 14, y);
    y += 10;
  }

  // 4. Project Summary Box
  if (y > 210) {
    doc.addPage();
    y = 45;
  }

  doc.setFillColor(243, 244, 246);
  doc.rect(14, y, 182, 66, "F");
  
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("Project Cost & Payment Summary", 18, y + 7);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Original Contract Amount:", 18, y + 15);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(originalContract), 140, y + 15);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text("Total Extra Work Amount (+):", 18, y + 21);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(totalAdditions), 140, y + 21);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text("Total Reduced Work Amount (-):", 18, y + 27);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(totalDeductions), 140, y + 27);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text("Project Bifurcation / Scopes (-):", 18, y + 33);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(Math.abs(scopeAdjustment)), 140, y + 33);

  // Highlight box for Revised Total Project Value
  doc.setFillColor(254, 243, 199); // Amber-100 highlight background
  doc.rect(16, y + 37, 178, 7, "F");

  doc.setFont("helvetica", "bold");
  doc.setTextColor(180, 83, 9); // Amber-800 color text
  doc.text("Revised Total Project Value:", 18, y + 42);
  doc.text(formatCurrency(revisedTotalProjectValue), 140, y + 42);

  // Less total received & outstanding
  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text("Less: Total Customer Payments Received:", 18, y + 50);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(totalReceived), 140, y + 50);

  // Highlight box for Balance Outstanding
  doc.setFillColor(219, 234, 254); // Light Blue highlight background (not dark)
  doc.rect(16, y + 55, 178, 7.5, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(30, 64, 175); // Blue-800 color text
  doc.text("Balance Outstanding:", 18, y + 60.5);
  doc.text(formatCurrency(outstandingBalance), 140, y + 60.5);

  addFooter(doc);
  doc.save(`${project.name.replace(/\s+/g, "_")}_Scope_and_Payments_Statement.pdf`);
};

export const generateBillingInvoicePDF = (project, additionalWorks, customerPayments, discounts) => {
  const doc = new jsPDF();
  addHeader(doc, "Project Billing Invoice & Statement");

  const originalContract = project.original_contract_amount !== undefined ? project.original_contract_amount : (project.contract_amount || 0);
  const scopeAdjustment = project.scope_adjustment ?? 0;
  const additions = additionalWorks.filter((item) => (item.amount || 0) >= 0);
  const deductions = additionalWorks.filter((item) => (item.amount || 0) < 0);

  const totalAdditions = additions.reduce((sum, item) => sum + item.amount, 0);
  const totalDeductions = deductions.reduce((sum, item) => sum + Math.abs(item.amount), 0);
  const totalDiscounts = discounts.reduce((sum, item) => sum + item.amount, 0);
  const revisedTotalProjectValue = originalContract + totalAdditions - totalDeductions - totalDiscounts + scopeAdjustment;

  const totalReceived = customerPayments.reduce((sum, p) => sum + p.amount, 0);
  const outstandingBalance = revisedTotalProjectValue - totalReceived;

  let y = 50;
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(project.name, 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Client: ${project.client_name} | Original Contract: ${formatCurrency(originalContract)}`, 14, y);
  y += 5;
  doc.text(`Date: ${formatDate(new Date())}`, 14, y);
  y += 10;

  const sortedPayments = [...customerPayments].sort((a, b) => new Date(a.payment_date) - new Date(b.payment_date));
  const sortedAdditions = [...additions].sort((a, b) => new Date(a.date) - new Date(b.date));
  const sortedDeductions = [...deductions].sort((a, b) => new Date(a.date) - new Date(b.date));
  const sortedDiscounts = [...discounts].sort((a, b) => new Date(a.date) - new Date(b.date));

  // 1. Customer Payments Table
  if (y > 230) {
    doc.addPage();
    y = 45;
  }
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("Customer Payments Received", 14, y);
  y += 2;
  
  if (sortedPayments.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [["Sr.No", "Date", "Receipt No.", "Mode", "Description", "Amount"]],
      body: sortedPayments.map((p, index) => [
        index + 1,
        formatDate(p.payment_date),
        p.receipt_number || "-",
        p.payment_mode,
        p.description || "-",
        formatCurrency(p.amount),
      ]),
      theme: "grid",
      headStyles: { fillColor: [15, 23, 42], fontSize: 9, fontStyle: "bold" },
      styles: { fontSize: 8 },
      foot: [["", "", "", "Total Received:", formatCurrency(totalReceived)]],
      footStyles: { fillColor: [243, 244, 246], textColor: [0, 0, 0], fontStyle: "bold", fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    y += 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No payments received yet.", 14, y);
    y += 10;
  }

  // 2. Extra Work Table
  if (y > 230) {
    doc.addPage();
    y = 45;
  }
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(21, 128, 61); // Green-700
  doc.text("Extra Work (+)", 14, y);
  y += 2;

  if (sortedAdditions.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [["Sr.No", "Date", "Variation Title", "Description", "Amount"]],
      body: sortedAdditions.map((item, index) => [
        index + 1,
        formatDate(item.date),
        item.title,
        item.description || "-",
        formatCurrency(item.amount),
      ]),
      theme: "grid",
      headStyles: { fillColor: [220, 252, 231], textColor: [21, 128, 61], fontSize: 9, fontStyle: "bold" },
      styles: { fontSize: 8 },
      columnStyles: {
        4: { textColor: [21, 128, 61], fontStyle: "bold" }
      },
      foot: [["", "", "", "Total Extra Work:", formatCurrency(totalAdditions)]],
      footStyles: { fillColor: [240, 253, 244], textColor: [21, 128, 61], fontStyle: "bold", fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    y += 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No extra work registered.", 14, y);
    y += 10;
  }

  // 3. Reduced Work Table
  if (y > 230) {
    doc.addPage();
    y = 45;
  }
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(185, 28, 28); // Red-700
  doc.text("Reduced Work (-)", 14, y);
  y += 2;

  if (sortedDeductions.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [["Sr.No", "Date", "Variation Title", "Description", "Amount"]],
      body: sortedDeductions.map((item, index) => [
        index + 1,
        formatDate(item.date),
        item.title,
        item.description || "-",
        formatCurrency(Math.abs(item.amount)),
      ]),
      theme: "grid",
      headStyles: { fillColor: [254, 226, 226], textColor: [185, 28, 28], fontSize: 9, fontStyle: "bold" },
      styles: { fontSize: 8 },
      columnStyles: {
        4: { textColor: [185, 28, 28], fontStyle: "bold" }
      },
      foot: [["", "", "", "Total Reduced Work:", formatCurrency(totalDeductions)]],
      footStyles: { fillColor: [254, 242, 242], textColor: [185, 28, 28], fontStyle: "bold", fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    y += 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No reduced work registered.", 14, y);
    y += 10;
  }

  // 4. Discounts Table (Only if discounts exist)
  if (sortedDiscounts.length > 0) {
    if (y > 230) {
      doc.addPage();
      y = 45;
    }
    doc.setFontSize(11);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(245, 158, 11); // Amber-500
    doc.text("Discounts Given (-)", 14, y);
    y += 2;

    autoTable(doc, {
      startY: y,
      head: [["Sr.No", "Date", "Discount Label", "Description", "Amount"]],
      body: sortedDiscounts.map((item, index) => [
        index + 1,
        formatDate(item.date),
        item.title,
        item.description || "-",
        formatCurrency(item.amount),
      ]),
      theme: "grid",
      headStyles: { fillColor: [254, 243, 199], textColor: [217, 119, 6], fontSize: 9, fontStyle: "bold" },
      styles: { fontSize: 8 },
      columnStyles: {
        4: { textColor: [217, 119, 6], fontStyle: "bold" }
      },
      foot: [["", "", "", "Total Discounts:", formatCurrency(totalDiscounts)]],
      footStyles: { fillColor: [255, 251, 235], textColor: [217, 119, 6], fontStyle: "bold", fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // 5. Project Summary Box
  if (y > 200) {
    doc.addPage();
    y = 45;
  }

  const hasDiscount = totalDiscounts > 0;
  const hasScopes = scopeAdjustment !== 0;
  const boxHeight = 58 + (hasDiscount ? 6 : 0) + (hasScopes ? 6 : 0);
  doc.setFillColor(243, 244, 246);
  doc.rect(14, y, 182, boxHeight, "F");
  
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(hasDiscount ? "Project Cost, Discount & Billing Summary" : "Project Cost & Billing Summary", 18, y + 7);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Original Contract Amount:", 18, y + 15);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(originalContract), 140, y + 15);

  doc.setFont("helvetica", "normal");
  doc.text("Total Extra Work Amount (+):", 18, y + 21);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(totalAdditions), 140, y + 21);

  doc.setFont("helvetica", "normal");
  doc.text("Total Reduced Work Amount (-):", 18, y + 27);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(totalDeductions), 140, y + 27);

  let currentYOffset = 27;

  if (hasScopes) {
    doc.setFont("helvetica", "normal");
    doc.text("Project Bifurcation / Scopes (-):", 18, y + currentYOffset + 6);
    doc.setFont("helvetica", "bold");
    doc.text(formatCurrency(Math.abs(scopeAdjustment)), 140, y + currentYOffset + 6);
    currentYOffset += 6;
  }

  if (hasDiscount) {
    doc.setFont("helvetica", "normal");
    doc.text("Total Discount Amount (-):", 18, y + currentYOffset + 6);
    doc.setFont("helvetica", "bold");
    doc.text(formatCurrency(totalDiscounts), 140, y + currentYOffset + 6);
    currentYOffset += 6;
  }

  // Highlight box for Revised Total Project Value
  doc.setFillColor(254, 243, 199);
  doc.rect(16, y + currentYOffset + 4, 178, 7, "F");

  doc.setFont("helvetica", "bold");
  doc.setTextColor(180, 83, 9);
  doc.text("Revised Total Project Value:", 18, y + currentYOffset + 9);
  doc.text(formatCurrency(revisedTotalProjectValue), 140, y + currentYOffset + 9);

  // Less total received & outstanding
  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text("Less: Total Customer Payments Received:", 18, y + currentYOffset + 17);
  doc.setFont("helvetica", "bold");
  doc.text(formatCurrency(totalReceived), 140, y + currentYOffset + 17);

  // Highlight box for Balance Outstanding
  doc.setFillColor(219, 234, 254);
  doc.rect(16, y + currentYOffset + 22, 178, 7.5, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(30, 64, 175);
  doc.text("Balance Outstanding:", 18, y + currentYOffset + 27.5);
  doc.text(formatCurrency(outstandingBalance), 140, y + currentYOffset + 27.5);

  addFooter(doc);
  doc.save(`${project.name.replace(/\s+/g, "_")}_Billing_Invoice_Statement.pdf`);
};

export const generatePartnerProfitSharingPDF = (projects, partners, partnerSummaries) => {
  const doc = new jsPDF();
  addHeader(doc, "Partner Profit Sharing Report");

  let y = 48;

  // 1. Overall Summary Box
  doc.setFillColor(248, 250, 252); // Slate 50
  doc.setDrawColor(226, 232, 240); // Slate 200
  doc.roundedRect(14, y, 182, 28, 3, 3, "FD");

  const totalCompletedProjects = projects.length;
  const totalNetProfit = projects.reduce((sum, p) => sum + (p.net_profit || 0), 0);
  const totalPartnerPayouts = projects.reduce((sum, p) => 
    sum + p.partner_shares.reduce((subSum, s) => subSum + (s.calculated_payout || 0), 0)
  , 0);

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(100, 116, 139); // Slate 500
  doc.text("COMPLETED PROJECTS", 20, y + 10);
  doc.text("TOTAL NET PROFIT", 80, y + 10);
  doc.text("TOTAL DISTRIBUTED PAYOUT", 140, y + 10);

  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42); // Slate 900
  doc.text(String(totalCompletedProjects), 20, y + 20);
  
  doc.setTextColor(22, 101, 52); // Green 800
  doc.text(formatCurrency(totalNetProfit), 80, y + 20);

  doc.setTextColor(79, 70, 229); // Indigo 600
  doc.text(formatCurrency(totalPartnerPayouts), 140, y + 20);

  y += 40;

  // 2. Partner Earnings Summary Table
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("PARTNER EARNINGS SUMMARY", 14, y);
  y += 6;

  const summaryRows = Object.values(partnerSummaries).map(p => [
    p.name,
    String(p.projectsCount),
    formatCurrency(p.totalEarned),
    formatCurrency(p.totalSettled),
    formatCurrency(p.totalEarned - p.totalSettled)
  ]);

  autoTable(doc, {
    startY: y,
    head: [["Partner Name", "Mapped Projects", "Total Earnings", "Total Settled", "Outstanding Balance"]],
    body: summaryRows,
    theme: "striped",
    headStyles: { fillColor: [79, 70, 229], halign: "left" }, // Indigo 600
    columnStyles: {
      0: { halign: "left" },
      1: { halign: "center" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right", fontStyle: "bold" }
    },
    styles: { fontSize: 9 }
  });

  y = doc.lastAutoTable.finalY + 15;

  // 3. Project Allocations Table
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("PROJECT PROFIT ALLOCATIONS", 14, y);
  y += 6;

  const projectRows = projects.map(p => {
    const partnerSharesStr = p.partner_shares.map(s => `${s.partner_name} (${s.share_percentage}%)`).join(", ") || "-";
    const totalAllocated = p.partner_shares.reduce((sum, s) => sum + s.calculated_payout, 0);
    return [
      p.project_name,
      p.client_name,
      formatCurrency(p.revised_contract),
      formatCurrency(p.total_spent),
      formatCurrency(p.net_profit),
      partnerSharesStr,
      formatCurrency(totalAllocated)
    ];
  });

  autoTable(doc, {
    startY: y,
    head: [["Project Name", "Client", "Contract", "Spent", "Net Profit", "Partner Shares", "Payout Amount"]],
    body: projectRows,
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], halign: "left" }, // Slate 900
    columnStyles: {
      0: { halign: "left" },
      1: { halign: "left" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right", fontStyle: "bold" },
      5: { halign: "left" },
      6: { halign: "right", fontStyle: "bold" }
    },
    styles: { fontSize: 8 }
  });

  addFooter(doc);
  doc.save("Partner_Profit_Sharing_Report.pdf");
};

