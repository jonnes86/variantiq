/**
 * VariantIQ v2 — Lightweight Storefront Options Engine
 *
 * - Fetches matching Option Set via Shopify App Proxy (/apps/variantiq/options)
 * - Auto-matches native Shopify theme variant button styling by default
 * - Evaluates inline conditional display rules in real time
 * - Strictly enforces required visible options before Add to Cart / Buy Now
 * - Submits standard line item properties for free options, and uses
 *   multi-item /cart/add.js + Cart Transform linesMerge for paid add-ons
 */
(function () {
  if (window.__variantiqV2Initialized) return;
  window.__variantiqV2Initialized = true;

  function readConfig() {
    var el = document.getElementById("variantiq-storefront-config");
    if (!el) return null;
    try {
      return JSON.parse(el.textContent || "{}");
    } catch (e) {
      console.error("[VariantIQ] Invalid storefront config JSON:", e);
      return null;
    }
  }

  function findProductForm() {
    var forms = Array.from(document.querySelectorAll('form[action*="/cart/add"]'));
    if (forms.length === 0) return null;
    return (
      forms.find(function (f) {
        return f.querySelector('button[type="submit"], button[name="add"], input[type="submit"]');
      }) || forms[0]
    );
  }

  function findMountContainer(form) {
    var explicitMount = document.getElementById("variantiq-options-mount");
    if (explicitMount) return explicitMount;
    if (!form) return null;

    var mount = document.createElement("div");
    mount.id = "variantiq-options-mount";
    mount.className = "variantiq-options-mount";

    var submitBtn =
      form.querySelector(".product-form__buttons") ||
      form.querySelector('button[type="submit"]') ||
      form.querySelector('button[name="add"]') ||
      form.querySelector('input[type="submit"]');

    if (submitBtn && submitBtn.parentNode) {
      submitBtn.parentNode.insertBefore(mount, submitBtn);
    } else {
      form.appendChild(mount);
    }
    return mount;
  }

  function detectThemeStyles(root) {
    var uncheckedSelectors = [
      "variant-radios input:not(:checked) + label",
      ".product-form__input input:not(:checked) + label",
      ".variant-picker input:not(:checked) + label",
      ".variant-input input:not(:checked) + label",
      ".swatch-element input:not(:checked) + label",
      ".variant-picker__option input:not(:checked) + label",
    ];
    var checkedSelectors = [
      "variant-radios input:checked + label",
      ".product-form__input input:checked + label",
      ".variant-picker input:checked + label",
      ".variant-input input:checked + label",
      ".swatch-element input:checked + label",
      ".variant-picker__option input:checked + label",
    ];

    var normalEl = document.querySelector(uncheckedSelectors.join(", "));
    if (normalEl) {
      var cs = window.getComputedStyle(normalEl);
      if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)") {
        root.style.setProperty("--viq-bg", cs.backgroundColor);
      }
      if (cs.color) root.style.setProperty("--viq-text", cs.color);
      if (cs.borderColor) root.style.setProperty("--viq-border", cs.borderColor);
      if (cs.borderRadius) root.style.setProperty("--viq-radius", cs.borderRadius);
      if (cs.padding) root.style.setProperty("--viq-padding", cs.padding);
      if (cs.fontSize) root.style.setProperty("--viq-font-size", cs.fontSize);
      if (cs.fontFamily) root.style.setProperty("--viq-font-family", cs.fontFamily);
    }

    var activeEl = document.querySelector(checkedSelectors.join(", "));
    if (activeEl) {
      var acs = window.getComputedStyle(activeEl);
      if (acs.backgroundColor && acs.backgroundColor !== "rgba(0, 0, 0, 0)") {
        root.style.setProperty("--viq-selected-bg", acs.backgroundColor);
      }
      if (acs.color) root.style.setProperty("--viq-selected-text", acs.color);
    }
  }

  function applyCustomStyles(root, custom) {
    if (!custom) return;
    if (custom.buttonBg) root.style.setProperty("--viq-bg", custom.buttonBg);
    if (custom.buttonText) root.style.setProperty("--viq-text", custom.buttonText);
    if (custom.buttonBorder) root.style.setProperty("--viq-border", custom.buttonBorder);
    if (custom.selectedBg) root.style.setProperty("--viq-selected-bg", custom.selectedBg);
    if (custom.selectedText) root.style.setProperty("--viq-selected-text", custom.selectedText);
    if (typeof custom.borderRadius === "number") {
      root.style.setProperty("--viq-radius", custom.borderRadius + "px");
    }
  }

  function isOptionVisible(opt, selections) {
    var cond = opt.condition;
    if (!cond || !cond.enabled || !Array.isArray(cond.rules) || cond.rules.length === 0) {
      return true;
    }

    var results = cond.rules.map(function (rule) {
      var raw = selections[rule.optionId];
      var selectedList = Array.isArray(raw)
        ? raw.filter(Boolean)
        : typeof raw === "string" && raw.trim() !== ""
          ? [raw.trim()]
          : [];
      var targets = (rule.values || []).filter(Boolean);
      if (targets.length === 0) return true;

      var matched = targets.some(function (target) {
        if (target === "__non_empty__") return selectedList.length > 0;
        return selectedList.indexOf(target) !== -1;
      });

      return rule.operator === "not_equals" ? !matched : matched;
    });

    return cond.match === "any"
      ? results.some(Boolean)
      : results.every(Boolean);
  }

  function formatMoney(amount) {
    return "$" + Number(amount || 0).toFixed(2);
  }

  async function init() {
    var config = readConfig();
    if (!config || !config.productId) return;

    var params = new URLSearchParams({
      productId: String(config.productId),
      collectionIds: (config.collectionIds || []).join(","),
      tags: (config.tags || []).join(","),
    });

    var data;
    try {
      var res = await fetch(config.proxyUrl + "?" + params.toString(), {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      data = await res.json();
    } catch (e) {
      console.error("[VariantIQ] Failed to fetch options:", e);
      return;
    }

    var optionSet = data && data.optionSet;
    if (!optionSet || !Array.isArray(optionSet.options) || optionSet.options.length === 0) {
      return;
    }

    var form = findProductForm();
    var mount = findMountContainer(form);
    if (!mount) return;

    var root = document.createElement("div");
    root.className = "viq-root";

    if (optionSet.styleMode === "custom") {
      applyCustomStyles(root, optionSet.customStyles);
    } else {
      detectThemeStyles(root);
    }

    // Do NOT auto-preselect required options — shoppers must actively choose them
    var selections = {};
    var optionNodes = {};
    var errorNodes = {};

    var summaryEl = document.createElement("div");
    summaryEl.className = "viq-addon-summary";
    summaryEl.style.display = "none";

    var requiredHintEl = document.createElement("div");
    requiredHintEl.className = "viq-required-hint";
    requiredHintEl.style.display = "none";

    // Hidden container inside the native product form for syncing free properties
    var hiddenPropsContainer = null;
    if (form) {
      hiddenPropsContainer = document.createElement("div");
      hiddenPropsContainer.className = "viq-hidden-props";
      hiddenPropsContainer.style.display = "none";
      form.appendChild(hiddenPropsContainer);
    }

    function getMissingRequiredOptions() {
      var missing = [];
      optionSet.options.forEach(function (opt) {
        if (!isOptionVisible(opt, selections) || !opt.required) return;
        var raw = selections[opt.id];
        var hasVal = Array.isArray(raw)
          ? raw.length > 0
          : typeof raw === "string" && raw.trim().length > 0;
        if (!hasVal) missing.push(opt);
      });
      return missing;
    }

    function clearError(optionId) {
      if (errorNodes[optionId]) errorNodes[optionId].textContent = "";
      if (optionNodes[optionId]) optionNodes[optionId].classList.remove("has-error");
    }

    function showMissingErrors(missing) {
      var firstNode = null;
      missing.forEach(function (opt) {
        var verb = opt.type === "text" ? "enter" : "select";
        if (errorNodes[opt.id]) {
          errorNodes[opt.id].textContent = "Please " + verb + " " + opt.label + " before adding to cart.";
        }
        if (optionNodes[opt.id]) {
          optionNodes[opt.id].classList.add("has-error");
          if (!firstNode) firstNode = optionNodes[opt.id];
        }
      });
      if (firstNode && typeof firstNode.scrollIntoView === "function") {
        firstNode.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }

    function syncCartButtonLock(missing) {
      if (!form) return;
      var hasMissing = missing.length > 0;

      // Visually gate Add to Cart buttons (keep clickable so clicking reveals clear inline errors)
      var submitBtns = form.querySelectorAll(
        'button[type="submit"], button[name="add"], input[type="submit"], .product-form__submit'
      );
      submitBtns.forEach(function (btn) {
        btn.classList.toggle("viq-atc-locked", hasMissing);
        if (hasMissing) {
          btn.setAttribute("aria-disabled", "true");
        } else {
          btn.removeAttribute("aria-disabled");
        }
      });

      // Block Dynamic / Express Checkout buttons (Shop Pay, Buy It Now, Apple Pay)
      // until all required options are satisfied so shoppers can't bypass them
      var scope = form.closest("product-form") || form.parentElement || form;
      var paymentEls = scope.querySelectorAll(
        ".shopify-payment-button, shopify-accelerated-checkout, .shopify-payment-button__button"
      );
      paymentEls.forEach(function (el) {
        el.classList.toggle("viq-payment-locked", hasMissing);
      });

      if (hasMissing) {
        var names = missing.map(function (o) {
          return o.label;
        });
        requiredHintEl.textContent = "Required before adding to cart: " + names.join(", ");
        requiredHintEl.style.display = "block";
      } else {
        requiredHintEl.style.display = "none";
      }
    }

    function collectActiveState() {
      var visibleProps = {};
      var addonVariants = [];
      var addonTotal = 0;

      optionSet.options.forEach(function (opt) {
        if (!isOptionVisible(opt, selections)) return;
        var raw = selections[opt.id];

        if (opt.type === "text") {
          var txt = typeof raw === "string" ? raw.trim() : "";
          if (txt) {
            visibleProps[opt.label] = txt;
            var ch0 = opt.choices && opt.choices[0];
            if (ch0 && Number(ch0.price || 0) > 0) {
              addonTotal += Number(ch0.price);
              if (ch0.addonVariantId) addonVariants.push(ch0.addonVariantId);
            }
          }
          return;
        }

        var selected = Array.isArray(raw) ? raw.filter(Boolean) : raw ? [raw] : [];
        if (selected.length === 0) return;

        visibleProps[opt.label] = selected.join(", ");
        selected.forEach(function (label) {
          var match = (opt.choices || []).find(function (c) {
            return c.label === label;
          });
          if (match && Number(match.price || 0) > 0) {
            addonTotal += Number(match.price);
            if (match.addonVariantId) addonVariants.push(match.addonVariantId);
          }
        });
      });

      return {
        visibleProps: visibleProps,
        addonVariants: addonVariants,
        addonTotal: Math.round(addonTotal * 100) / 100,
      };
    }

    function syncVisibilityAndForm() {
      optionSet.options.forEach(function (opt) {
        var node = optionNodes[opt.id];
        if (!node) return;
        var visible = isOptionVisible(opt, selections);
        node.hidden = !visible;
        if (!visible) clearError(opt.id);
      });

      var state = collectActiveState();
      var missing = getMissingRequiredOptions();

      syncCartButtonLock(missing);

      if (state.addonTotal > 0) {
        summaryEl.textContent = "Selected add-ons: +" + formatMoney(state.addonTotal);
        summaryEl.style.display = "block";
      } else {
        summaryEl.style.display = "none";
      }

      if (hiddenPropsContainer) {
        hiddenPropsContainer.innerHTML = "";
        Object.keys(state.visibleProps).forEach(function (key) {
          var input = document.createElement("input");
          input.type = "hidden";
          input.name = "properties[" + key + "]";
          input.value = state.visibleProps[key];
          hiddenPropsContainer.appendChild(input);
        });
      }
    }

    // Build DOM for each option
    optionSet.options.forEach(function (opt) {
      var wrap = document.createElement("div");
      wrap.className = "viq-option";

      var labelEl = document.createElement("div");
      labelEl.className = "viq-label";
      var labelText = document.createElement("span");
      labelText.textContent = opt.label;
      labelEl.appendChild(labelText);

      if (opt.required) {
        var req = document.createElement("span");
        req.className = "viq-required";
        req.textContent = "*";
        labelEl.appendChild(req);
      }

      var swatchCaption = null;
      if (opt.type === "swatches") {
        swatchCaption = document.createElement("span");
        swatchCaption.className = "viq-selected-caption";
        labelEl.appendChild(swatchCaption);
      }

      wrap.appendChild(labelEl);

      // BUTTONS / PILLS
      if (opt.type === "buttons") {
        var row = document.createElement("div");
        row.className = "viq-buttons";
        var btns = [];

        (opt.choices || []).forEach(function (ch) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "viq-btn";
          btn.textContent =
            ch.label + (Number(ch.price || 0) > 0 ? " (+" + formatMoney(ch.price) + ")" : "");

          btn.addEventListener("click", function () {
            selections[opt.id] = selections[opt.id] === ch.label && !opt.required ? "" : ch.label;
            btns.forEach(function (b) {
              b.el.classList.toggle("is-selected", selections[opt.id] === b.label);
            });
            clearError(opt.id);
            syncVisibilityAndForm();
          });

          btns.push({ el: btn, label: ch.label });
          row.appendChild(btn);
        });

        wrap.appendChild(row);
      }

      // SWATCHES
      if (opt.type === "swatches") {
        var swRow = document.createElement("div");
        swRow.className = "viq-swatches";
        var swBtns = [];

        (opt.choices || []).forEach(function (ch) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.title = ch.label;
          btn.className = "viq-swatch-btn";

          var dot = document.createElement("span");
          dot.className =
            "viq-swatch-dot" + (optionSet.swatchShape === "square" ? " is-square" : "");
          dot.style.backgroundColor = ch.color || "#3f3f46";
          if (ch.imageUrl) {
            dot.style.backgroundImage = "url(" + ch.imageUrl + ")";
          }
          btn.appendChild(dot);

          if (optionSet.showSwatchLabels) {
            var nm = document.createElement("span");
            nm.className = "viq-swatch-name";
            nm.textContent =
              ch.label + (Number(ch.price || 0) > 0 ? " +" + formatMoney(ch.price) : "");
            btn.appendChild(nm);
          }

          btn.addEventListener("click", function () {
            selections[opt.id] = selections[opt.id] === ch.label && !opt.required ? "" : ch.label;
            swBtns.forEach(function (b) {
              b.el.classList.toggle("is-selected", selections[opt.id] === b.label);
            });
            if (swatchCaption) {
              swatchCaption.textContent = selections[opt.id] ? "— " + selections[opt.id] : "";
            }
            clearError(opt.id);
            syncVisibilityAndForm();
          });

          swBtns.push({ el: btn, label: ch.label });
          swRow.appendChild(btn);
        });

        wrap.appendChild(swRow);
      }

      // DROPDOWN
      if (opt.type === "dropdown") {
        var sel = document.createElement("select");
        sel.className = "viq-select";
        var emptyOpt = document.createElement("option");
        emptyOpt.value = "";
        emptyOpt.textContent = "Select " + opt.label + "...";
        sel.appendChild(emptyOpt);

        (opt.choices || []).forEach(function (ch) {
          var o = document.createElement("option");
          o.value = ch.label;
          o.textContent =
            ch.label + (Number(ch.price || 0) > 0 ? " (+" + formatMoney(ch.price) + ")" : "");
          sel.appendChild(o);
        });

        sel.addEventListener("change", function () {
          selections[opt.id] = sel.value;
          clearError(opt.id);
          syncVisibilityAndForm();
        });

        wrap.appendChild(sel);
      }

      // TEXT INPUT
      if (opt.type === "text") {
        var inp = document.createElement("input");
        inp.type = "text";
        inp.className = "viq-input";
        if (opt.placeholder) inp.placeholder = opt.placeholder;
        if (opt.maxLength) inp.maxLength = Number(opt.maxLength);

        var meta = document.createElement("div");
        meta.className = "viq-input-meta";
        var priceHint = document.createElement("span");
        var textPrice = opt.choices && opt.choices[0] ? Number(opt.choices[0].price || 0) : 0;
        if (textPrice > 0) {
          priceHint.textContent = "+" + formatMoney(textPrice) + " when filled";
        }
        var counter = document.createElement("span");
        if (opt.maxLength) counter.textContent = "0/" + opt.maxLength;
        meta.appendChild(priceHint);
        meta.appendChild(counter);

        inp.addEventListener("input", function () {
          selections[opt.id] = inp.value;
          if (opt.maxLength) counter.textContent = inp.value.length + "/" + opt.maxLength;
          clearError(opt.id);
          syncVisibilityAndForm();
        });

        wrap.appendChild(inp);
        if (textPrice > 0 || opt.maxLength) wrap.appendChild(meta);
      }

      // CHECKBOX / ADD-ONS
      if (opt.type === "checkbox") {
        var cbWrap = document.createElement("div");
        cbWrap.className = "viq-checkboxes";
        var cbRows = [];

        (opt.choices || []).forEach(function (ch) {
          var rowEl = document.createElement("label");
          rowEl.className = "viq-checkbox-row";

          var left = document.createElement("span");
          left.className = "viq-checkbox-left";
          var cb = document.createElement("input");
          cb.type = "checkbox";
          var txt = document.createElement("span");
          txt.textContent = ch.label;
          left.appendChild(cb);
          left.appendChild(txt);
          rowEl.appendChild(left);

          if (Number(ch.price || 0) > 0) {
            var pBadge = document.createElement("span");
            pBadge.className = "viq-price-badge";
            pBadge.textContent = "+" + formatMoney(ch.price);
            rowEl.appendChild(pBadge);
          }

          cb.addEventListener("change", function () {
            var current = Array.isArray(selections[opt.id]) ? selections[opt.id].slice() : [];
            if (opt.multiSelect) {
              if (cb.checked) {
                if (current.indexOf(ch.label) === -1) current.push(ch.label);
              } else {
                current = current.filter(function (x) {
                  return x !== ch.label;
                });
              }
            } else {
              current = cb.checked ? [ch.label] : [];
              cbRows.forEach(function (r) {
                if (r.cb !== cb) {
                  r.cb.checked = false;
                  r.rowEl.classList.remove("is-selected");
                }
              });
            }
            selections[opt.id] = current;
            rowEl.classList.toggle("is-selected", cb.checked);
            clearError(opt.id);
            syncVisibilityAndForm();
          });

          cbRows.push({ cb: cb, rowEl: rowEl });
          cbWrap.appendChild(rowEl);
        });

        wrap.appendChild(cbWrap);
      }

      var errEl = document.createElement("div");
      errEl.className = "viq-error-msg";
      wrap.appendChild(errEl);

      optionNodes[opt.id] = wrap;
      errorNodes[opt.id] = errEl;
      root.appendChild(wrap);
    });

    root.appendChild(summaryEl);
    root.appendChild(requiredHintEl);
    mount.appendChild(root);
    syncVisibilityAndForm();

    // Enforce required options & Paid Add-On Cart Transform Submission
    if (form) {
      // Layer 1: Capture-phase click guard on Add to Cart & Express Checkout buttons
      // Runs BEFORE any theme click handler (Dawn, Horizon, Prestige, Impulse, etc.)
      document.addEventListener(
        "click",
        function (event) {
          var target = event.target;
          if (!target || typeof target.closest !== "function") return;
          var btn = target.closest(
            'button[type="submit"], button[name="add"], input[type="submit"], .product-form__submit, .shopify-payment-button, shopify-accelerated-checkout'
          );
          if (!btn) return;
          var scope = form.closest("product-form") || form.parentElement || form;
          if (!form.contains(btn) && !scope.contains(btn)) return;

          var missing = getMissingRequiredOptions();
          if (missing.length > 0) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            showMissingErrors(missing);
          }
        },
        true
      );

      // Layer 2: Capture-phase form submit guard + Paid Add-On bundling
      form.addEventListener(
        "submit",
        async function (event) {
          var missing = getMissingRequiredOptions();
          if (missing.length > 0) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            showMissingErrors(missing);
            return;
          }

          var state = collectActiveState();

          // If NO paid add-ons are selected, let the native Shopify form submit untouched!
          if (state.addonVariants.length === 0) {
            syncVisibilityAndForm();
            return;
          }

          // Paid add-ons selected: stop theme's native AJAX handler so we don't double-add,
          // and bundle main product + UNLISTED add-on variants in one /cart/add.js request
          // so Shopify's Cart Transform (linesMerge) merges them cleanly into 1 line item!
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();

          var variantInput = form.querySelector('input[name="id"], select[name="id"]');
          var mainVariantId = variantInput ? variantInput.value : null;
          if (!mainVariantId) return;

          var qtyInput = form.querySelector('input[name="quantity"]');
          var quantity = Math.max(1, parseInt((qtyInput && qtyInput.value) || "1", 10) || 1);
          var groupId = "viq_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);

          var mainProps = Object.assign({}, state.visibleProps, {
            _variantiq_group: groupId,
            _variantiq_role: "parent",
          });

          var items = [
            {
              id: Number(mainVariantId),
              quantity: quantity,
              properties: mainProps,
            },
          ];

          state.addonVariants.forEach(function (addonVarId) {
            items.push({
              id: Number(addonVarId),
              quantity: quantity,
              properties: {
                _variantiq_group: groupId,
                _variantiq_role: "addon",
              },
            });
          });

          var submitBtn = form.querySelector('button[type="submit"], button[name="add"], input[type="submit"]');
          if (submitBtn) submitBtn.disabled = true;

          try {
            var addRes = await fetch("/cart/add.js", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify({ items: items }),
            });
            if (!addRes.ok) {
              throw new Error("Add to cart failed (" + addRes.status + ")");
            }
            window.location.href = "/cart";
          } catch (err) {
            console.error("[VariantIQ] Paid add-on cart submission failed:", err);
            if (submitBtn) submitBtn.disabled = false;
          }
        },
        true
      );

      // Re-apply lock if theme scripts inject dynamic payment buttons asynchronously
      setTimeout(function () {
        syncCartButtonLock(getMissingRequiredOptions());
      }, 800);
      setTimeout(function () {
        syncCartButtonLock(getMissingRequiredOptions());
      }, 2000);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
