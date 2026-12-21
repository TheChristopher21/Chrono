import React from 'react';
import ModalOverlay from '../../components/ModalOverlay';
import PropTypes from "prop-types";
import { getUserDisplayName } from '../../utils/userDisplay';
import useDialogFocus from '../../hooks/useDialogFocus';

const PrintUserTimesModal = ({
                                 printUserModalVisible,
                                 printUser,
                                 availableUsers,
                                 printUserStartDate,
                                 printUserEndDate,
                                 setPrintUser,
                                 setPrintUserStartDate,
                                 setPrintUserEndDate,
                                 handlePrintUserTimesPeriodSubmit,
                                 setPrintUserModalVisible,
                                 printing = false,
                                 t
                             }) => {
    const fieldId = React.useId();
    const dialogRef = React.useRef(null);
    useDialogFocus(dialogRef, printUserModalVisible);
    const close = () => { if (!printing) setPrintUserModalVisible(false); };
    const sortedUsers = React.useMemo(() => {
        return [...availableUsers].sort((a, b) => {
            const aName = getUserDisplayName(a).toLowerCase();
            const bName = getUserDisplayName(b).toLowerCase();
            if (aName < bName) return -1;
            if (aName > bName) return 1;
            return 0;
        });
    }, [availableUsers]);

    const hasSelectedUserInList = sortedUsers.some(user => user.username === printUser);

    if (!printUserModalVisible) return null;

    return (
        <div className="admin-dashboard scoped-dashboard">
            <ModalOverlay visible={printUserModalVisible} onClose={close}>
                <div ref={dialogRef} className="modal-content" role="dialog" aria-modal="true"
                    aria-labelledby={`${fieldId}-title`} tabIndex={-1}>
                    <h3 id={`${fieldId}-title`}>{t('adminDashboard.printUserTimesTitle', 'Zeiten drucken für')}</h3>
                    <div className="form-group">
                        <label htmlFor={`${fieldId}-person`}>
                            {t('adminDashboard.selectUserLabel', 'Benutzer auswählen')}:
                        </label>
                        <select
                            id={`${fieldId}-person`}
                            value={printUser || ''}
                            disabled={printing}
                            onChange={(e) => setPrintUser(e.target.value)}
                        >
                            <option value="" disabled>
                                {t('adminDashboard.selectUserPlaceholder', 'Bitte Benutzer wählen')}
                            </option>
                            {!hasSelectedUserInList && printUser && (
                                <option value={printUser}>{printUser}</option>
                            )}
                            {sortedUsers.map(user => {
                                const displayName = getUserDisplayName(user);
                                return (
                                    <option key={user.username} value={user.username}>
                                        {displayName}
                                    </option>
                                );
                            })}
                        </select>
                    </div>
                    <div className="form-group">
                        <label htmlFor={`${fieldId}-start`}>{t('adminDashboard.startDate', 'Startdatum')}:</label>
                        <input
                            id={`${fieldId}-start`}
                            type="date"
                            disabled={printing}
                            value={printUserStartDate}
                            onChange={(e) => setPrintUserStartDate(e.target.value)}
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor={`${fieldId}-end`}>{t('adminDashboard.endDate', 'Enddatum')}:</label>
                        <input
                            id={`${fieldId}-end`}
                            type="date"
                            disabled={printing}
                            value={printUserEndDate}
                            onChange={(e) => setPrintUserEndDate(e.target.value)}
                        />
                    </div>
                    <div className="modal-buttons">
                        <button onClick={handlePrintUserTimesPeriodSubmit} disabled={printing || !printUser || !printUserStartDate || !printUserEndDate || printUserStartDate > printUserEndDate}>
                            {printing ? t('loading', 'Wird geladen …') : t('adminDashboard.button.print', 'Drucken')}
                        </button>
                        <button disabled={printing} onClick={close}>
                            {t('cancel', 'Abbrechen')}
                        </button>
                    </div>
                </div>
            </ModalOverlay>
        </div>
    );
};

PrintUserTimesModal.propTypes = {
    printUserModalVisible: PropTypes.bool.isRequired,
    printing: PropTypes.bool,
    printUser: PropTypes.string,
    availableUsers: PropTypes.arrayOf(PropTypes.shape({
        username: PropTypes.string.isRequired,
        firstName: PropTypes.string,
        lastName: PropTypes.string,
    })).isRequired,
    printUserStartDate: PropTypes.string.isRequired,
    printUserEndDate: PropTypes.string.isRequired,
    setPrintUser: PropTypes.func.isRequired,
    setPrintUserStartDate: PropTypes.func.isRequired,
    setPrintUserEndDate: PropTypes.func.isRequired,
    handlePrintUserTimesPeriodSubmit: PropTypes.func.isRequired,
    setPrintUserModalVisible: PropTypes.func.isRequired,
    t: PropTypes.func
};
export default PrintUserTimesModal;
