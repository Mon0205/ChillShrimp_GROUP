export { listCustomers, listSalesBatches, listSalesOrders, getSalesOrder, getRevenueReport, getCombinedRevenueReport } from './get.js'
export { createCustomer, createSalesOrder, confirmSalesOrder, cancelSalesOrder, closeSalesOrder, createSalesDelivery, createSalesPayment, quickSale } from './post.js'
export { updateCustomer, updateSalesOrder } from './patch.js'
export { serializeOrder } from '../../../services/sales/sales.service.js'
