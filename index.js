const midtransClient = require('midtrans-client');
const crypto = require('crypto');
const productsData = require('./products.json');

// Midtrans Configuration
const snap = new midtransClient.Snap({
    isProduction: true,
    serverKey: 'Mid-server-MvCBIby0haOKAQcN8SQWMuzp',
    clientKey: 'Mid-client-39wLDpap6KFs9ntj'
});

// Digiflazz Configuration
const DIGIFLAZZ = {
    username: 'vojoceD7Y1Zg',
    apiKey: 'e4f8f93e-8629-5374-85a7-fa5f3907c8ea',
    url: 'https://api.digiflazz.com/v1'
};

// In-memory storage
const transactions = new Map();
const pendingPayments = new Map();
const customerBalances = new Map(); // Customer wallet storage

// Helper: Get customer balance
function getCustomerBalance(phone) {
    if (!customerBalances.has(phone)) {
        customerBalances.set(phone, {
            balance: 0,
            transactions: []
        });
    }
    return customerBalances.get(phone);
}

// Helper: Update customer balance
function updateCustomerBalance(phone, amount, type, description) {
    const customer = getCustomerBalance(phone);
    customer.balance += amount;
    customer.transactions.push({
        type: type,
        amount: amount,
        description: description,
        balance_after: customer.balance,
        timestamp: new Date().toISOString()
    });
    return customer;
}

// Generate Digiflazz signature
function generateSignature(refId) {
    const data = DIGIFLAZZ.username + DIGIFLAZZ.apiKey + refId;
    return crypto.createHash('md5').update(data).digest('hex');
}

// Call Digiflazz API
async function callDigiflazz(endpoint, data) {
    const response = await fetch(`${DIGIFLAZZ.url}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
    return await response.json();
}

// Purchase product from Digiflazz
async function purchaseProduct(buyerSkuCode, customerId, refId) {
    try {
        const signature = generateSignature(refId);
        
        const result = await callDigiflazz('transaction', {
            username: DIGIFLAZZ.username,
            buyer_sku_code: buyerSkuCode,
            customer_no: customerId,
            ref_id: refId,
            sign: signature
        });
        
        return result;
    } catch (error) {
        console.error('Purchase error:', error);
        throw error;
    }
}

module.exports = async (req, res) => {
    // Enable CORS
    res.setHeader('Access-Control-Allow-Credentials', true);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
    res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    const { pathname } = new URL(req.url, `http://${req.headers.host}`);

    // Health check
    if (pathname === '/' || pathname === '/api' || pathname === '/api/') {
        return res.status(200).json({ 
            status: 'OK', 
            message: 'PayPoint API with Static Products is running',
            timestamp: new Date().toISOString(),
            total_products: productsData.total,
            integrations: {
                midtrans: true,
                digiflazz: true
            }
        });
    }

    // Get customer balance
    if (pathname === '/api/customer/balance' && req.method === 'GET') {
        try {
            const url = new URL(req.url, `http://${req.headers.host}`);
            const phone = url.searchParams.get('phone');
            
            if (!phone) {
                return res.status(400).json({
                    success: false,
                    message: 'Phone number required'
                });
            }
            
            const customer = getCustomerBalance(phone);
            
            return res.status(200).json({
                success: true,
                phone: phone,
                balance: customer.balance,
                transactions: customer.transactions.slice(-10).reverse() // Last 10
            });
            
        } catch (error) {
            return res.status(500).json({
                success: false,
                message: 'Failed to get balance',
                error: error.message
            });
        }
    }

    // Create top-up transaction
    if (pathname === '/api/customer/topup' && req.method === 'POST') {
        try {
            const { phone, amount } = req.body;
            
            if (!phone || !amount) {
                return res.status(400).json({
                    success: false,
                    message: 'Phone and amount required'
                });
            }
            
            const topupAmount = parseInt(amount);
            if (topupAmount < 10000) {
                return res.status(400).json({
                    success: false,
                    message: 'Minimum top-up: Rp 10.000'
                });
            }
            
            const orderId = `TOPUP-${Date.now()}`;
            
            // Save pending top-up
            pendingPayments.set(orderId, {
                orderId,
                type: 'topup',
                phone: phone,
                amount: topupAmount,
                status: 'pending',
                created_at: new Date().toISOString()
            });
            
            // Create Midtrans transaction
            const parameter = {
                transaction_details: {
                    order_id: orderId,
                    gross_amount: topupAmount
                },
                customer_details: {
                    first_name: 'Customer ' + phone.substring(0, 4),
                    email: phone + '@customer.com',
                    phone: phone
                },
                item_details: [
                    {
                        id: 'topup',
                        price: topupAmount,
                        quantity: 1,
                        name: 'Top-Up Saldo'
                    }
                ]
            };
            
            const transaction = await snap.createTransaction(parameter);
            
            return res.status(200).json({
                success: true,
                order_id: orderId,
                snap_token: transaction.token,
                redirect_url: transaction.redirect_url
            });
            
        } catch (error) {
            console.error('Top-up error:', error);
            return res.status(500).json({
                success: false,
                message: 'Failed to create top-up',
                error: error.message
            });
        }
    }

    // Get balance
    if (pathname === '/api/balance' && req.method === 'GET') {
        try {
            const refId = 'BAL' + Date.now();
            const signature = generateSignature(refId);
            
            const result = await callDigiflazz('cek-saldo', {
                cmd: 'deposit',
                username: DIGIFLAZZ.username,
                sign: signature
            });
            
            return res.status(200).json({
                success: true,
                balance: result.data?.deposit || 0,
                raw: result
            });
            
        } catch (error) {
            return res.status(500).json({
                success: false,
                message: 'Failed to get balance',
                error: error.message
            });
        }
    }

    // Get products from static list
    if (pathname === '/api/products' && req.method === 'GET') {
        try {
            const url = new URL(req.url, `http://${req.headers.host}`);
            const type = url.searchParams.get('type') || 'pulsa';
            
            // Filter by category
            let filtered = productsData.products.filter(p => {
                if (type === 'pulsa') return p.category === 'Pulsa';
                if (type === 'data') return p.category === 'Data';
                if (type === 'pln') return p.category === 'PLN';
                if (type === 'emoney') return p.category === 'E-Money';
                return false;
            });
            
            return res.status(200).json({
                success: true,
                type: type,
                count: filtered.length,
                products: filtered
            });
        } catch (error) {
            return res.status(500).json({
                success: false,
                message: 'Failed to get products',
                error: error.message
            });
        }
    }

    // Create transaction with real product
    if (pathname === '/api/create-transaction' && req.method === 'POST') {
        try {
            const {
                sku,
                customer_no,
                product_name,
                price,
                customer_email,
                customer_name,
                payment_method // 'midtrans' or 'balance'
            } = req.body;

            if (!sku || !customer_no || !price || !customer_email || !customer_name) {
                return res.status(400).json({
                    success: false,
                    message: 'Missing required fields'
                });
            }

            // Find product in our list
            const product = productsData.products.find(p => p.sku === sku);
            if (!product) {
                return res.status(404).json({
                    success: false,
                    message: 'Product not found'
                });
            }

            const adminFee = product.admin_fee;
            const totalAmount = product.total;
            const orderId = `PPOB-${Date.now()}`;
            
            // Check payment method
            if (payment_method === 'balance') {
                // Pay with balance
                const customer = getCustomerBalance(customer_no);
                
                if (customer.balance < totalAmount) {
                    return res.status(400).json({
                        success: false,
                        message: 'Insufficient balance',
                        required: totalAmount,
                        current: customer.balance,
                        shortfall: totalAmount - customer.balance
                    });
                }
                
                // Deduct balance
                updateCustomerBalance(customer_no, -totalAmount, 'purchase', `${product.name} - ${customer_no}`);
                
                // Process immediately with Digiflazz
                try {
                    const purchaseResult = await purchaseProduct(
                        product.sku,
                        customer_no,
                        orderId
                    );
                    
                    // Save completed transaction
                    transactions.set(orderId, {
                        orderId,
                        sku: product.sku,
                        customer_no,
                        product_name: product.name,
                        price: product.price,
                        admin_fee: adminFee,
                        total: totalAmount,
                        customer_email,
                        customer_name,
                        payment_method: 'balance',
                        status: 'success',
                        digiflazz_response: purchaseResult,
                        completed_at: new Date().toISOString()
                    });
                    
                    return res.status(200).json({
                        success: true,
                        order_id: orderId,
                        payment_method: 'balance',
                        message: 'Transaction successful',
                        balance_remaining: customer.balance
                    });
                    
                } catch (error) {
                    // Refund balance if purchase failed
                    updateCustomerBalance(customer_no, totalAmount, 'refund', `Refund: ${product.name}`);
                    
                    return res.status(500).json({
                        success: false,
                        message: 'Purchase failed, balance refunded',
                        error: error.message
                    });
                }
                
            } else {
                // Pay with Midtrans (original flow)
                // Save pending payment
                pendingPayments.set(orderId, {
                    orderId,
                    type: 'purchase',
                    sku: product.sku,
                    customer_no,
                    product_name: product.name,
                    price: product.price,
                    admin_fee: adminFee,
                    total: totalAmount,
                    customer_email,
                    customer_name,
                    status: 'pending',
                    created_at: new Date().toISOString()
                });

                // Create Midtrans transaction
                const parameter = {
                    transaction_details: {
                        order_id: orderId,
                        gross_amount: totalAmount
                    },
                    customer_details: {
                        first_name: customer_name,
                        email: customer_email,
                        phone: customer_no
                    },
                    item_details: [
                        {
                            id: product.sku,
                            price: product.price,
                            quantity: 1,
                            name: product.name
                        },
                        {
                            id: 'admin-fee',
                            price: adminFee,
                            quantity: 1,
                            name: 'Biaya Admin'
                        }
                    ]
                };

                const transaction = await snap.createTransaction(parameter);

                return res.status(200).json({
                    success: true,
                    order_id: orderId,
                    payment_method: 'midtrans',
                    snap_token: transaction.token,
                    redirect_url: transaction.redirect_url
                });
            }

        } catch (error) {
            console.error('Transaction error:', error);
            return res.status(500).json({
                success: false,
                message: 'Failed to create transaction',
                error: error.message
            });
        }
    }

    // Midtrans notification webhook
    if (pathname === '/api/midtrans-notification' && req.method === 'POST') {
        try {
            const coreApi = new midtransClient.CoreApi({
                isProduction: true,
                serverKey: 'Mid-server-MvCBIby0haOKAQcN8SQWMuzp',
                clientKey: 'Mid-client-39wLDpap6KFs9ntj'
            });

            const notification = req.body;
            const statusResponse = await coreApi.transaction.notification(notification);

            const orderId = statusResponse.order_id;
            const transactionStatus = statusResponse.transaction_status;
            const fraudStatus = statusResponse.fraud_status;

            console.log(`Notification: ${orderId} - ${transactionStatus} - ${fraudStatus}`);

            // If payment success, purchase from Digiflazz
            if ((transactionStatus === 'capture' && fraudStatus === 'accept') || 
                transactionStatus === 'settlement') {
                
                const pendingPayment = pendingPayments.get(orderId);
                
                if (pendingPayment && pendingPayment.status === 'pending') {
                    
                    // Check if it's a top-up
                    if (pendingPayment.type === 'topup') {
                        console.log(`Processing top-up for ${pendingPayment.phone}...`);
                        
                        // Add balance
                        updateCustomerBalance(
                            pendingPayment.phone,
                            pendingPayment.amount,
                            'topup',
                            `Top-Up via Midtrans`
                        );
                        
                        transactions.set(orderId, {
                            ...pendingPayment,
                            status: 'success',
                            completed_at: new Date().toISOString()
                        });
                        
                        pendingPayments.delete(orderId);
                        console.log(`✅ Top-up ${orderId} completed successfully!`);
                        
                    } else {
                        // Process purchase
                        console.log(`Processing purchase for ${orderId}...`);
                        console.log(`SKU: ${pendingPayment.sku}, Customer: ${pendingPayment.customer_no}`);
                        
                        try {
                            // Purchase from Digiflazz using buyer_sku_code
                            const purchaseResult = await purchaseProduct(
                                pendingPayment.sku,
                                pendingPayment.customer_no,
                                orderId
                            );
                            
                            console.log('Digiflazz result:', purchaseResult);
                            
                            // Save completed transaction
                            const completedTrx = {
                                ...pendingPayment,
                                status: 'success',
                                digiflazz_response: purchaseResult,
                                completed_at: new Date().toISOString()
                            };
                            
                            transactions.set(orderId, completedTrx);
                            pendingPayments.delete(orderId);
                            
                            console.log(`✅ Transaction ${orderId} completed successfully!`);
                            
                        } catch (error) {
                            console.error(`❌ Digiflazz purchase failed for ${orderId}:`, error);
                            
                            // Save failed transaction
                            transactions.set(orderId, {
                                ...pendingPayment,
                                status: 'failed',
                                error: error.message,
                                failed_at: new Date().toISOString()
                            });
                        }
                    }
                }
            }

            return res.status(200).json({
                success: true,
                message: 'Notification processed'
            });

        } catch (error) {
            console.error('Notification error:', error);
            return res.status(500).json({
                success: false,
                message: 'Failed to process notification',
                error: error.message
            });
        }
    }

    // Get transaction history
    if (pathname === '/api/transactions' && req.method === 'GET') {
        const allTransactions = Array.from(transactions.values());
        return res.status(200).json({
            success: true,
            count: allTransactions.length,
            transactions: allTransactions
        });
    }

    // Get single transaction
    if (pathname.startsWith('/api/transaction/') && req.method === 'GET') {
        const orderId = pathname.split('/').pop();
        const transaction = transactions.get(orderId) || pendingPayments.get(orderId);
        
        if (transaction) {
            return res.status(200).json({
                success: true,
                transaction
            });
        }
        
        return res.status(404).json({
            success: false,
            message: 'Transaction not found'
        });
    }

    // 404
    return res.status(404).json({
        success: false,
        message: 'Endpoint not found'
    });
};
