import { h } from 'vue';
import { ElMessageBox } from 'element-plus';
import FirstPasswordChangeDialog from './FirstPasswordChangeDialog.vue';
import { readFirstPasswordChallenge } from './first-password-change.mjs';

// Called by all login paths before token persistence or navigation. No challenge is stored in Vuex/localStorage.
export function openFirstPasswordChange(result, { post, completed, closed = () => {} }) {
    readFirstPasswordChallenge(result); // Reject incomplete/expired server contracts before mounting.
    let settled = false;
    const finish = success => { if (!settled) { settled = true; ElMessageBox.close(); closed(); if (success) completed(); } };
    ElMessageBox({ title: '修改初始密码', message: h(FirstPasswordChangeDialog, {
        result, post, completed: () => finish(true), cancel: () => finish(false)
    }), customClass: 'mci-first-password-change-shell', showConfirmButton: false, showCancelButton: false,
    showClose: false, closeOnClickModal: false, closeOnPressEscape: false, draggable: true,
    center: false, appendTo: document.body }).catch(() => {});
    return () => finish(false);
}
