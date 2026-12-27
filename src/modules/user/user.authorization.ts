import { RoleEnum } from "../../common/enum";

export const endpoint = {
    profile: [RoleEnum.USER, RoleEnum.ADMIN],
    restoreUser: [RoleEnum.ADMIN]
}